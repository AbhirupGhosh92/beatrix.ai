// The grouped functions. Each operation keeps its own handler, so its token, cookie and permission
// checks are unchanged; the body is `{ op, ...fields }` (`op`, because adminSetUser sends `action`).
// Keep in step with src/lib/functionGroups.ts (scripts/check-function-groups.mjs).
import { adminGetFile, adminListFiles, adminSaveFile } from "./admin";
import {
  applicationCreate,
  applicationCreateResume,
  applicationDelete,
  applicationGet,
  applicationList,
  applicationUpdate,
} from "./applications";
import { getConfig } from "./config";
import { ApiError, privateEndpoint } from "./http";
import type { Operation } from "./http";
import { adminListResumeOwners, adminPurgeResumeOwner } from "./resumeAdmin";
import { resumeCreate, resumeDelete, resumeGet, resumeList, resumeSave } from "./resumes";
import { sessionCreate, sessionVerify } from "./session";
import { adminListUsers, adminSetUser } from "./users";

function group(operations: Record<string, Operation>) {
  return privateEndpoint(async ({ op, ...body }) => {
    if (typeof op !== "string" || !Object.hasOwn(operations, op)) throw new ApiError(400, "Unknown operation.");
    return operations[op].handler(body);
  });
}

export const core = group({ sessionCreate, sessionVerify, getConfig });

export const resumes = group({
  resumeList,
  resumeGet,
  resumeCreate,
  resumeSave,
  resumeDelete,
  applicationList,
  applicationGet,
  applicationCreate,
  applicationUpdate,
  applicationDelete,
  applicationCreateResume,
});

export const admin = group({
  adminListFiles,
  adminGetFile,
  adminSaveFile,
  adminListUsers,
  adminSetUser,
  adminListResumeOwners,
  adminPurgeResumeOwner,
});
