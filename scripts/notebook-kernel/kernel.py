"""Notebook kernel: a small stdlib-only Python executor (OpenSpec change `notebooks`, design D7).

Protocol: one JSON request per line on the original stdin, one JSON response per line on fd 3 (never on
stdout, so user code that prints or starts subprocesses cannot corrupt it). After starting, the kernel
sends {"event": "ready"}. Requests:
  {"id": str, "op": "run", "code": str, "limits": {...}}
  {"id": str, "op": "ping"}
A run response is {"id", "status": "ok"|"error"|"interrupted", "executionCount", "outputs": [...]},
where outputs follow src/lib/notebookDoc.ts. SIGINT raises KeyboardInterrupt in the running cell and the
kernel stays alive with its state. matplotlib, pandas and PIL are converted only when already imported
by the user's code; none of them is required.
"""
import ast
import base64
import io
import json
import os
import signal
import sys
import tempfile
import traceback

REQ = os.fdopen(os.dup(0), "r", encoding="utf-8", newline="\n")
RESP = os.fdopen(3, "w", encoding="utf-8", newline="\n")
# User code must not read the request stream (os.system("cat") would eat requests).
_devnull = os.open(os.devnull, os.O_RDONLY)
os.dup2(_devnull, 0)
os.close(_devnull)
sys.stdin = io.StringIO("")

signal.signal(signal.SIGINT, signal.default_int_handler)

DEFAULTS = {
    "maxOutputTextBytes": 200_000,
    "maxImageBytes": 1_000_000,
    "maxImagesPerCell": 10,
    "maxTableRows": 200,
    "maxTableColumns": 50,
}
GLOBALS = {"__name__": "__main__", "__builtins__": __builtins__}
COUNT = 0
KERNEL_FILE = os.path.abspath(__file__)


def send(obj):
    RESP.write(json.dumps(obj, ensure_ascii=False) + "\n")
    RESP.flush()


class Capture(io.TextIOBase):
    """Collects text but stops storing once well past the cap (memory stays bounded)."""

    def __init__(self, cap):
        self.cap = cap
        self.parts = []
        self.size = 0
        self.cut = False

    def writable(self):
        return True

    def write(self, s):
        if not isinstance(s, str):
            s = str(s)
        if self.cut:
            return len(s)
        room = self.cap * 2 - self.size  # characters; the exact byte cut happens in trim()
        if len(s) > room:
            s = s[: max(room, 0)]
            self.cut = True
        self.parts.append(s)
        self.size += len(s)
        return len(s)

    def text(self):
        return "".join(self.parts)


def trim(text, cap):
    """Cut text to at most `cap` UTF-8 bytes on a character boundary; returns (text, was_cut)."""
    raw = text.encode("utf-8", "replace")
    if len(raw) <= cap:
        return text, False
    return raw[:cap].decode("utf-8", "ignore"), True


def stream_outputs(name, text, cut_already, cap, outputs):
    if not text and not cut_already:
        return
    text, cut = trim(text, cap)
    if text:
        outputs.append({"type": "stream", "name": name, "text": text})
    if cut or cut_already:
        outputs.append({"type": "notice", "text": "Output cut at %d bytes." % cap})


def fd_capture_start():
    out = tempfile.TemporaryFile()
    err = tempfile.TemporaryFile()
    saved = (os.dup(1), os.dup(2))
    os.dup2(out.fileno(), 1)
    os.dup2(err.fileno(), 2)
    return out, err, saved


def fd_capture_end(state, cap):
    out, err, saved = state
    os.dup2(saved[0], 1)
    os.dup2(saved[1], 2)
    os.close(saved[0])
    os.close(saved[1])
    texts = []
    for f in (out, err):
        f.seek(0)
        data = f.read(cap + 1)
        f.close()
        texts.append(data.decode("utf-8", "replace"))
    return texts


def clean_traceback(etype, value, tb):
    # Drop the kernel's own frames: keep only frames from the cell code.
    while tb is not None and os.path.abspath(tb.tb_frame.f_code.co_filename) == KERNEL_FILE:
        tb = tb.tb_next
    return "".join(traceback.format_exception(etype, value, tb))


def error_output(etype, value, tb, cap):
    msg, _ = trim(str(value), cap)
    tbtext, _ = trim(clean_traceback(etype, value, tb), cap)
    return {"type": "error", "name": etype.__name__[:200], "message": msg, "traceback": tbtext}


def png_output(data, limits, outputs, counter):
    if counter[0] >= limits["maxImagesPerCell"]:
        if counter[0] == limits["maxImagesPerCell"]:
            outputs.append({"type": "notice", "text": "More than %d images; the rest were dropped." % limits["maxImagesPerCell"]})
            counter[0] += 1
        return
    if len(data) > limits["maxImageBytes"]:
        outputs.append({"type": "notice", "text": "An image over %d bytes was dropped." % limits["maxImageBytes"]})
        return
    counter[0] += 1
    outputs.append({"type": "image", "mime": "image/png", "dataBase64": base64.b64encode(data).decode("ascii")})


def table_output(columns, rows, limits):
    cut = False
    cols = [str(c) for c in columns]
    if len(cols) > limits["maxTableColumns"]:
        cols = cols[: limits["maxTableColumns"]]
        cut = True
    body = []
    for r in rows:
        if len(body) >= limits["maxTableRows"]:
            cut = True
            break
        body.append([str(v) for v in list(r)[: len(cols)]])
    out = {"type": "table", "columns": cols, "rows": body}
    if cut:
        out["truncated"] = True
    return out


def convert_value(value, limits, outputs, counter):
    """Rich conversion for known objects; returns True when handled. Never imports a library itself."""
    mod = type(value).__module__ or ""
    try:
        if mod.startswith("matplotlib") and hasattr(value, "savefig"):
            buf = io.BytesIO()
            value.savefig(buf, format="png", bbox_inches="tight")
            png_output(buf.getvalue(), limits, outputs, counter)
            return True
        if mod.startswith("PIL") and hasattr(value, "save") and hasattr(value, "size"):
            buf = io.BytesIO()
            value.save(buf, format="PNG")
            png_output(buf.getvalue(), limits, outputs, counter)
            return True
        if hasattr(value, "to_pandas") and not hasattr(value, "columns"):
            value = value.to_pandas()
        if hasattr(value, "columns") and hasattr(value, "values") and hasattr(value, "head"):
            head = value.head(limits["maxTableRows"] + 1)
            rows = head.values.tolist()
            outputs.append(table_output(list(value.columns), rows, limits))
            return True
    except Exception:
        return False
    return False


def flush_figures(limits, outputs, counter):
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    try:
        for num in list(plt.get_fignums()):
            fig = plt.figure(num)
            buf = io.BytesIO()
            fig.savefig(buf, format="png", bbox_inches="tight")
            png_output(buf.getvalue(), limits, outputs, counter)
        plt.close("all")
    except Exception:
        pass


def run(code, limits):
    global COUNT
    COUNT += 1
    cap = limits["maxOutputTextBytes"]
    outputs = []
    status = "ok"
    out_cap, err_cap = Capture(cap), Capture(cap)
    old = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out_cap, err_cap
    fds = fd_capture_start()
    result_value = None
    has_result = False
    err = None
    try:
        tree = ast.parse(code, "<cell>", "exec")
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        exec(compile(tree, "<cell>", "exec"), GLOBALS)
        if last is not None:
            result_value = eval(compile(last, "<cell>", "eval"), GLOBALS)
            has_result = result_value is not None
    except KeyboardInterrupt:
        status = "interrupted"
        err = ("KeyboardInterrupt", "Execution interrupted.", None)
    except SystemExit as e:
        status = "error"
        err = ("SystemExit", "The cell called exit (%s)." % (e.code,), None)
    except BaseException:
        status = "error"
        err = sys.exc_info()
    finally:
        try:
            sys.stdout, sys.stderr = old
            fd_texts = fd_capture_end(fds, cap)
        except BaseException:
            fd_texts = ["", ""]
    counter = [0]
    try:
        stream_outputs("stdout", out_cap.text() + fd_texts[0], out_cap.cut, cap, outputs)
        stream_outputs("stderr", err_cap.text() + fd_texts[1], err_cap.cut, cap, outputs)
        if has_result:
            if not convert_value(result_value, limits, outputs, counter):
                text, cut = trim(repr(result_value), cap)
                outputs.append({"type": "result", "text": text})
                if cut:
                    outputs.append({"type": "notice", "text": "Output cut at %d bytes." % cap})
        flush_figures(limits, outputs, counter)
    except KeyboardInterrupt:
        status = "interrupted"
    if err is not None:
        if err[2] is None and isinstance(err[0], str):
            outputs.append({"type": "error", "name": err[0], "message": err[1], "traceback": err[0] + ": " + err[1]})
        else:
            outputs.append(error_output(err[0], err[1], err[2], cap))
    return {"status": status, "executionCount": COUNT, "outputs": outputs}


def merged_limits(raw):
    limits = dict(DEFAULTS)
    if isinstance(raw, dict):
        for k in DEFAULTS:
            v = raw.get(k)
            if isinstance(v, int) and not isinstance(v, bool) and v >= 0:
                limits[k] = v
    return limits


def main():
    send({"event": "ready"})
    while True:
        try:
            line = REQ.readline()
        except KeyboardInterrupt:
            continue
        if not line:
            return
        try:
            req = json.loads(line)
            rid = req.get("id")
            if req.get("op") == "run" and isinstance(req.get("code"), str):
                res = run(req["code"], merged_limits(req.get("limits")))
                res["id"] = rid
                send(res)
            else:
                send({"id": rid, "status": "ok", "executionCount": COUNT, "outputs": []})
        except KeyboardInterrupt:
            send({"id": None, "status": "interrupted", "executionCount": COUNT, "outputs": []})
        except Exception:
            send({"id": None, "status": "error", "executionCount": COUNT,
                  "outputs": [{"type": "error", "name": "KernelError", "message": "The kernel could not read the request.", "traceback": ""}]})


if __name__ == "__main__":
    main()
