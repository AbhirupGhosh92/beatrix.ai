// The one data layer for the browser's calls to this site's own /api/* routes (the session cookie is
// sent automatically; admin routes also get the Firebase ID token). Each request's loading, success
// and error state lives here, errors keep the HTTP status so callers can tell a 409 from the rest,
// and notifications.ts turns the outcomes into snackbars.
import { createApi } from '@reduxjs/toolkit/query/react'
import type { BaseQueryFn } from '@reduxjs/toolkit/query/react'
import { isRole } from '../lib/access.ts'
import type { Role } from '../lib/access.ts'
import { getIdToken } from '../lib/firebase.ts'
import { getJupyterEndpoint } from '../lib/jupyterEndpointStore.ts'
import { JUPYTER_BASE_HEADER, JUPYTER_TOKEN_HEADER } from '../lib/jupyterLocal.ts'
import type { JupyterSource } from '../lib/jupyterLocal.ts'
import { clearUploadProgress, setUploadProgress } from '../lib/blogUploadProgress.ts'
import type { ApplicationInput, ApplicationList, ApplicationSummary } from '../lib/applicationTypes.ts'
import type {
  BlogBookmarks,
  BlogImage,
  BlogList,
  BlogPost,
  BlogSaveArg,
  CommentAddResult,
  PostEngagement,
} from '../lib/blogTypes.ts'
import type { BlogEditorConfig, BlogHeader } from '../data/blogConfig.ts'
import type { NotebookEditorConfig, NotebookHeader } from '../data/notebookConfig.ts'
import type { SitesEditorConfig } from '../data/sitesConfig.ts'
import type { SiteDetail, SiteSummary, UploadPayload } from '../lib/siteTypes.ts'
import type { ImportReport } from '../lib/nbformat.ts'
import type { NotebookImportResult, NotebookSavePayload, NotebookSaveResult, NotebookSummary, StoredNotebook } from '../lib/notebookResponses.ts'
import type { BuilderConfig, ResumeEnvelope, ResumeSummary } from '../lib/resumeTypes.ts'
import type { ResumeData, ResumeView, Structure } from '../lib/resumeValidation.ts'

export interface ApiError {
  /** HTTP status, or 0 when the request never reached the site. */
  status: number
  message: string
}

export interface ApiRequest {
  url: string
  method?: string
  body?: unknown
  /** Send the signed-in Firebase ID token (the /api/admin routes). */
  admin?: boolean
}

/** The hand-off routes that use an owner-entered JupyterLab: the status route and the per-notebook routes (not `/check`). */
const JUPYTER_ENDPOINT_URL = /^\/api\/notebooks\/(jupyter(\?.*)?$|[^/?]+\/jupyter\/)/

/**
 * The two endpoint headers, only for the hand-off URLs and read from the browser store at send time, never
 * from an endpoint argument: the token therefore is not in Redux state, cache keys or devtools.
 */
function jupyterHeaders(url: string): Record<string, string> {
  if (!JUPYTER_ENDPOINT_URL.test(url)) return {}
  const endpoint = getJupyterEndpoint()
  return endpoint ? { [JUPYTER_BASE_HEADER]: endpoint.base, [JUPYTER_TOKEN_HEADER]: endpoint.token } : {}
}

export type JupyterCheckResult = { ok: true; base: string } | { ok: false; message: string }

/**
 * Asks the site to verify a pasted JupyterLab address (`POST /api/notebooks/jupyter/check`). A plain function,
 * NOT an RTK mutation: a mutation's argument is kept in the store, and this one carries the token. Errors come
 * back as a message for the form (no snackbar); nothing is stored here.
 */
export async function checkJupyterAddress(address: string): Promise<JupyterCheckResult> {
  try {
    const res = await fetch('/api/notebooks/jupyter/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
      cache: 'no-store',
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok && data?.ok === true && typeof data.base === 'string') return { ok: true, base: data.base }
    return { ok: false, message: data?.error || `Request failed (${res.status}).` }
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection and try again.' }
  }
}

export const baseQuery: BaseQueryFn<ApiRequest, unknown, ApiError> = async ({ url, method = 'GET', body, admin }) => {
  try {
    const token = admin ? await getIdToken() : null
    const res = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...jupyterHeaders(url),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { error: { status: res.status, message: data?.error || `Request failed (${res.status}).` } }
    return { data }
  } catch {
    return { error: { status: 0, message: 'Could not reach the server. Check your connection and try again.' } }
  }
}

export interface TailorResult {
  stub?: boolean
  data: ResumeData
}

export interface SkillMatchResult {
  stub?: boolean
  matchPercent: number
  matched: string[]
  missing: string[]
}

export type AccessAction = 'add' | 'setRole' | 'revoke' | 'restore'

export interface AccessUser {
  email: string
  displayName: string
  role: Role
  allowed: boolean
  createdAt: string | null
  lastLoginAt: string | null
}

/** Someone without access who still owns resume or application data (counts only, never content). */
export interface DataOwner {
  email: string
  /** Resumes. */
  count: number
  applications: number
  bytes: number
  updatedAt: string | null
}

export interface CmsFileItem {
  filename: string
  displayName: string
  exists: boolean
  size: number
  updatedAt: string | null
}

export interface CmsFileContent extends CmsFileItem {
  content: string
}

export interface SaveResumeArg {
  id: string
  title: string
  data: ResumeData
  structure?: Structure
  view?: ResumeView | null
  generation: string
  /** Autosave: update the sync indicator only, no success snackbar. */
  silent?: boolean
}

export const api = createApi({
  reducerPath: 'api',
  baseQuery,
  tagTypes: ['Session', 'Resumes', 'Resume', 'ResumeConfig', 'Applications', 'Application', 'Users', 'Owners', 'CmsFiles', 'CmsFile', 'BlogPosts', 'BlogPost', 'BlogConfig', 'BlogHeaders', 'Engagement', 'Bookmarks', 'Notebooks', 'Notebook', 'NotebookConfig', 'NotebookHeaders', 'Sites', 'Site', 'SitesConfig'],
  endpoints: (build) => ({
    // Session: null role when logged out (401 is the normal anonymous answer, not a failure).
    getSessionRole: build.query<Role | null, void>({
      providesTags: ['Session'],
      async queryFn(_arg, _api, _extra, baseQ) {
        const result = await baseQ({ url: '/api/auth/me' })
        const role = (result.data as { role?: unknown } | undefined)?.role
        return { data: isRole(role) ? role : null }
      },
    }),
    signIn: build.mutation<{ success?: boolean }, { idToken: string }>({
      query: (body) => ({ url: '/api/auth/session', method: 'POST', body }),
      // A new session must never see the previous user's cached data.
      invalidatesTags: ['Session', 'Resumes', 'Resume', 'ResumeConfig', 'Applications', 'Application', 'BlogPosts', 'BlogPost', 'BlogConfig', 'Engagement', 'Bookmarks', 'Notebooks', 'Notebook', 'NotebookConfig', 'Sites', 'Site', 'SitesConfig'],
    }),
    signOut: build.mutation<{ success?: boolean }, void>({
      query: () => ({ url: '/api/auth/session', method: 'DELETE' }),
      invalidatesTags: ['Session', 'Resumes', 'Resume', 'ResumeConfig', 'Applications', 'Application', 'BlogPosts', 'BlogPost', 'BlogConfig', 'Engagement', 'Bookmarks', 'Notebooks', 'Notebook', 'NotebookConfig', 'Sites', 'Site', 'SitesConfig'],
    }),

    // Blog: the author's own posts (the public home headers are the one public read).
    getBlogConfig: build.query<BlogEditorConfig, void>({
      query: () => ({ url: '/api/blog/config' }),
      providesTags: ['BlogConfig'],
    }),
    listBlogPosts: build.query<BlogList, { all: boolean }>({
      query: ({ all }) => ({ url: all ? '/api/blog?scope=all' : '/api/blog' }),
      providesTags: ['BlogPosts'],
    }),
    getBlogPost: build.query<BlogPost, string>({
      query: (id) => ({ url: `/api/blog/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'BlogPost', id }],
      // The editor holds the working copy; a cached older version must never reopen as the post.
      keepUnusedDataFor: 0,
    }),
    saveBlogPost: build.mutation<BlogPost, BlogSaveArg>({
      query: ({ id, ...body }) => ({ url: id ? `/api/blog/${id}` : '/api/blog', method: id ? 'PUT' : 'POST', body }),
      invalidatesTags: ['BlogPosts', 'BlogHeaders'],
    }),
    deleteBlogPost: build.mutation<{ success: boolean }, string>({
      query: (id) => ({ url: `/api/blog/${id}`, method: 'DELETE' }),
      invalidatesTags: ['BlogPosts', 'BlogHeaders'],
    }),
    // An XMLHttpRequest (fetch cannot report upload progress) to the same route with the same body;
    // loaded/total of the request body go to the client-only progress store, keyed by `uploadId`.
    uploadBlogImage: build.mutation<BlogImage, { postId: string; name: string; dataBase64: string; uploadId?: string }>({
      queryFn: ({ postId, name, dataBase64, uploadId }) =>
        new Promise((resolve) => {
          const unreachable = { error: { status: 0, message: 'Could not reach the server. Check your connection and try again.' } }
          const finish = (result: { data: BlogImage } | { error: ApiError }) => {
            if (uploadId) clearUploadProgress(uploadId)
            resolve(result)
          }
          try {
            const xhr = new XMLHttpRequest()
            xhr.open('POST', `/api/blog/${postId}/images`)
            xhr.setRequestHeader('Content-Type', 'application/json')
            if (uploadId) {
              xhr.upload.onprogress = (event) => {
                if (event.lengthComputable) setUploadProgress(uploadId, event.loaded, event.total)
              }
            }
            xhr.onerror = () => finish(unreachable)
            xhr.onabort = () => finish(unreachable)
            xhr.ontimeout = () => finish(unreachable)
            xhr.onload = () => {
              let data: { error?: string } & Partial<BlogImage> = {}
              try {
                data = JSON.parse(xhr.responseText) ?? {}
              } catch {
                data = {}
              }
              if (xhr.status < 200 || xhr.status >= 300) {
                finish({ error: { status: xhr.status, message: data.error || `Request failed (${xhr.status}).` } })
              } else {
                finish({ data: data as BlogImage })
              }
            }
            xhr.send(JSON.stringify({ name, dataBase64 }))
          } catch {
            finish(unreachable)
          }
        }),
    }),
    // Blog engagement (any signed-in user): likes, bookmarks and comments on a published post.
    getPostEngagement: build.query<PostEngagement, string>({
      query: (id) => ({ url: `/api/posts/${id}/engagement` }),
      providesTags: (_r, _e, id) => [{ type: 'Engagement', id }],
    }),
    // One older page of comments (`before` = the createdAt of the oldest one shown); used with the lazy hook.
    getOlderComments: build.query<PostEngagement, { id: string; before: string }>({
      query: ({ id, before }) => ({ url: `/api/posts/${id}/engagement?before=${encodeURIComponent(before)}` }),
      keepUnusedDataFor: 0,
    }),
    toggleLike: build.mutation<{ liked: boolean; likeCount: number }, string>({
      query: (id) => ({ url: `/api/posts/${id}/like`, method: 'POST' }),
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          api.util.updateQueryData('getPostEngagement', id, (draft) => {
            if (!draft.viewer) return
            draft.viewer.liked = !draft.viewer.liked
            draft.likeCount = Math.max(0, draft.likeCount + (draft.viewer.liked ? 1 : -1))
          }),
        )
        try {
          const { data } = await queryFulfilled
          dispatch(
            api.util.updateQueryData('getPostEngagement', id, (draft) => {
              if (draft.viewer) draft.viewer.liked = data.liked
              draft.likeCount = data.likeCount
            }),
          )
        } catch {
          patch.undo()
        }
      },
    }),
    toggleBookmark: build.mutation<{ bookmarked: boolean }, string>({
      query: (id) => ({ url: `/api/posts/${id}/bookmark`, method: 'POST' }),
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          api.util.updateQueryData('getPostEngagement', id, (draft) => {
            if (draft.viewer) draft.viewer.bookmarked = !draft.viewer.bookmarked
          }),
        )
        try {
          const { data } = await queryFulfilled
          dispatch(
            api.util.updateQueryData('getPostEngagement', id, (draft) => {
              if (draft.viewer) draft.viewer.bookmarked = data.bookmarked
            }),
          )
        } catch {
          patch.undo()
        }
      },
      invalidatesTags: ['Bookmarks'],
    }),
    addComment: build.mutation<CommentAddResult, { id: string; text: string }>({
      query: ({ id, text }) => ({ url: `/api/posts/${id}/comments`, method: 'POST', body: { text } }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Engagement', id }],
    }),
    removeComment: build.mutation<{ commentCount: number }, { id: string; commentId: string }>({
      query: ({ id, commentId }) => ({ url: `/api/posts/${id}/comments/${commentId}`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Engagement', id }],
    }),
    getBookmarks: build.query<BlogBookmarks, void>({
      query: () => ({ url: '/api/bookmarks' }),
      providesTags: ['Bookmarks'],
    }),
    getBlogHeaders: build.query<BlogHeader[], void>({
      query: () => ({ url: '/api/blog/headers' }),
      providesTags: ['BlogHeaders'],
    }),

    // Notebooks: the author's own notebooks (the public headers are the one public read).
    getNotebookConfig: build.query<NotebookEditorConfig, void>({
      query: () => ({ url: '/api/notebooks/config' }),
      providesTags: ['NotebookConfig'],
    }),
    listNotebooks: build.query<{ notebooks: NotebookSummary[]; canSeeAll: boolean }, { all: boolean }>({
      query: ({ all }) => ({ url: all ? '/api/notebooks?scope=all' : '/api/notebooks' }),
      providesTags: ['Notebooks'],
    }),
    getNotebook: build.query<StoredNotebook, string>({
      query: (id) => ({ url: `/api/notebooks/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'Notebook', id }],
      // The workspace holds the working copy; a cached older version must never reopen as the notebook.
      keepUnusedDataFor: 0,
    }),
    // The parsed .ipynb is sent as `notebook` (the function sanitises it again); the answer carries the report.
    importNotebook: build.mutation<NotebookImportResult, { title?: string; notebook: unknown }>({
      query: (body) => ({ url: '/api/notebooks', method: 'POST', body }),
      invalidatesTags: ['Notebooks'],
    }),
    replaceNotebook: build.mutation<NotebookImportResult, { id: string; notebook: unknown; version: number }>({
      query: ({ id, ...body }) => ({ url: `/api/notebooks/${id}/import`, method: 'POST', body }),
      invalidatesTags: (_r, _e, { id }) => ['Notebooks', 'NotebookHeaders', { type: 'Notebook', id }],
    }),
    createNotebook: build.mutation<StoredNotebook, { title?: string } | void>({
      query: (body) => ({ url: '/api/notebooks/create', method: 'POST', body: body ?? {} }),
      invalidatesTags: ['Notebooks'],
    }),
    // Metadata and, with `cells`, the cell edits; the answer carries the stored notebook and the report.
    saveNotebook: build.mutation<NotebookSaveResult, { id: string } & NotebookSavePayload>({
      query: ({ id, ...body }) => ({ url: `/api/notebooks/${id}`, method: 'PUT', body }),
      invalidatesTags: (_r, _e, { id }) => ['Notebooks', 'NotebookHeaders', { type: 'Notebook', id }],
    }),
    // Local JupyterLab hand-off (development only; the server answers 403 on a deployed site). Never carries
    // the Jupyter token. No success snackbars; status polls must be quiet in the notifications listener.
    getJupyterStatus: build.query<{ available: boolean; running: boolean; source?: JupyterSource | null; url?: string }, void>({
      query: () => ({ url: '/api/notebooks/jupyter' }),
      keepUnusedDataFor: 0,
    }),
    getJupyterSyncStatus: build.query<
      { running: boolean; exists: boolean; lastModified: string | null; changed: boolean },
      { id: string; since?: string | null }
    >({
      query: ({ id, since }) => ({
        url: `/api/notebooks/${id}/jupyter/status${since ? `?since=${encodeURIComponent(since)}` : ''}`,
      }),
      keepUnusedDataFor: 0,
    }),
    pushToJupyter: build.mutation<
      { file: string; openUrl: string; lastModified: string },
      { id: string; force?: boolean }
    >({
      query: ({ id, force }) => ({ url: `/api/notebooks/${id}/jupyter/push`, method: 'POST', body: { force: force === true } }),
    }),
    pullFromJupyter: build.mutation<
      { notebook: StoredNotebook; report: ImportReport; lastModified: string },
      { id: string; baseVersion: number }
    >({
      query: ({ id, baseVersion }) => ({ url: `/api/notebooks/${id}/jupyter/pull`, method: 'POST', body: { baseVersion } }),
      invalidatesTags: (_r, _e, { id }) => ['Notebooks', 'NotebookHeaders', { type: 'Notebook', id }],
    }),
    deleteNotebook: build.mutation<{ success: boolean }, string>({
      query: (id) => ({ url: `/api/notebooks/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Notebooks', 'NotebookHeaders'],
    }),
    publishNotebook: build.mutation<StoredNotebook, { id: string; description?: string }>({
      query: ({ id, description }) => ({ url: `/api/notebooks/${id}/publish`, method: 'POST', body: { description } }),
      invalidatesTags: ['Notebooks', 'NotebookHeaders'],
    }),
    unpublishNotebook: build.mutation<StoredNotebook, string>({
      query: (id) => ({ url: `/api/notebooks/${id}/publish`, method: 'DELETE' }),
      invalidatesTags: ['Notebooks', 'NotebookHeaders'],
    }),
    getNotebookHeaders: build.query<NotebookHeader[], void>({
      query: () => ({ url: '/api/notebook/headers' }),
      providesTags: ['NotebookHeaders'],
    }),

    // Static sites: the author's own sites (the public pages are server rendered, not fetched here).
    getSitesConfig: build.query<SitesEditorConfig, void>({
      query: () => ({ url: '/api/sites/config' }),
      providesTags: ['SitesConfig'],
    }),
    listSites: build.query<{ sites: SiteSummary[]; canSeeAll: boolean }, { all: boolean }>({
      query: ({ all }) => ({ url: all ? '/api/sites?scope=all' : '/api/sites' }),
      providesTags: ['Sites'],
    }),
    getSite: build.query<{ site: SiteDetail }, string>({
      query: (name) => ({ url: `/api/sites/${encodeURIComponent(name)}` }),
      providesTags: (_r, _e, name) => [{ type: 'Site', id: name }],
      // The page holds the version it edits; a cached older detail must never reopen.
      keepUnusedDataFor: 0,
    }),
    // No `version` creates the site; with `version` the draft files are replaced.
    uploadSite: build.mutation<{ site: SiteDetail }, { name: string; title?: string; version?: number; upload: UploadPayload }>({
      query: (body) => ({ url: '/api/sites', method: 'POST', body }),
      invalidatesTags: (_r, _e, { name }) => ['Sites', { type: 'Site', id: name }],
    }),
    saveSite: build.mutation<{ site: SiteDetail }, { name: string; version: number; title: string }>({
      query: ({ name, ...body }) => ({ url: `/api/sites/${encodeURIComponent(name)}`, method: 'PATCH', body }),
      invalidatesTags: (_r, _e, { name }) => ['Sites', { type: 'Site', id: name }],
    }),
    publishSite: build.mutation<{ site: SiteDetail }, { name: string; version: number }>({
      query: ({ name, version }) => ({ url: `/api/sites/${encodeURIComponent(name)}/publish`, method: 'POST', body: { version } }),
      invalidatesTags: (_r, _e, { name }) => ['Sites', { type: 'Site', id: name }],
    }),
    unpublishSite: build.mutation<{ site: SiteDetail }, { name: string; version: number }>({
      query: ({ name, version }) => ({ url: `/api/sites/${encodeURIComponent(name)}/publish`, method: 'DELETE', body: { version } }),
      invalidatesTags: (_r, _e, { name }) => ['Sites', { type: 'Site', id: name }],
    }),
    deleteSite: build.mutation<{ success: boolean }, string>({
      query: (name) => ({ url: `/api/sites/${encodeURIComponent(name)}`, method: 'DELETE' }),
      invalidatesTags: ['Sites'],
    }),
    previewSite: build.mutation<{ token: string; expiresAt: string }, string>({
      query: (name) => ({ url: `/api/sites/${encodeURIComponent(name)}/preview`, method: 'POST' }),
    }),

    // Resume builder.
    getResumeConfig: build.query<BuilderConfig, void>({
      query: () => ({ url: '/api/resumes/config' }),
      providesTags: ['ResumeConfig'],
    }),
    listResumes: build.query<{ resumes: ResumeSummary[]; cap: number | null }, void>({
      query: () => ({ url: '/api/resumes' }),
      providesTags: ['Resumes'],
    }),
    getResume: build.query<ResumeEnvelope, string>({
      query: (id) => ({ url: `/api/resumes/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'Resume', id }],
      // The workspace holds the working copy; a cached older version must never reopen as the resume.
      keepUnusedDataFor: 0,
    }),
    createResume: build.mutation<ResumeEnvelope, { title: string }>({
      query: (body) => ({ url: '/api/resumes', method: 'POST', body }),
      invalidatesTags: ['Resumes'],
    }),
    copyResume: build.mutation<ResumeEnvelope, string>({
      query: (copyFrom) => ({ url: '/api/resumes', method: 'POST', body: { copyFrom } }),
      invalidatesTags: ['Resumes'],
    }),
    saveResume: build.mutation<ResumeEnvelope, SaveResumeArg>({
      query: ({ id, title, data, structure, view, generation }) => ({
        url: `/api/resumes/${id}`,
        method: 'PUT',
        body: { title, data, ...(structure ? { structure } : {}), ...(view !== undefined ? { view } : {}), generation },
      }),
      invalidatesTags: ['Resumes'],
    }),
    deleteResume: build.mutation<{ success: boolean }, string>({
      query: (id) => ({ url: `/api/resumes/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Resumes', 'Applications'],
    }),

    // Job tracker.
    listApplications: build.query<ApplicationList, void>({
      query: () => ({ url: '/api/applications' }),
      providesTags: ['Applications'],
    }),
    createApplication: build.mutation<{ application: ApplicationSummary }, ApplicationInput>({
      query: (body) => ({ url: '/api/applications', method: 'POST', body }),
      invalidatesTags: ['Applications', 'Resumes'],
    }),
    updateApplication: build.mutation<{ application: ApplicationSummary }, { id: string; input: ApplicationInput }>({
      query: ({ id, input }) => ({ url: `/api/applications/${id}`, method: 'PUT', body: input }),
      invalidatesTags: ['Applications', 'Resumes'],
    }),
    deleteApplication: build.mutation<{ success: boolean }, string>({
      query: (id) => ({ url: `/api/applications/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Applications', 'Resumes'],
    }),

    // Admin (the Firebase ID token rides along; the Cloud Functions enforce the admin role).
    listUsers: build.query<{ users: AccessUser[]; truncated: boolean }, void>({
      query: () => ({ url: '/api/admin/users', admin: true }),
      providesTags: ['Users'],
    }),
    adminSetUser: build.mutation<unknown, { email: string; action: AccessAction; role?: Role }>({
      query: (body) => ({ url: '/api/admin/users', method: 'POST', body, admin: true }),
      invalidatesTags: ['Users', 'Owners'],
    }),
    listOwners: build.query<{ owners: DataOwner[]; truncated: boolean }, void>({
      query: () => ({ url: '/api/admin/resumes', admin: true }),
      providesTags: ['Owners'],
    }),
    adminPurgeOwner: build.mutation<{ deletedObjects: number; deletedApplications: number }, { email: string; confirmEmail: string }>({
      query: (body) => ({ url: '/api/admin/resumes', method: 'POST', body, admin: true }),
      invalidatesTags: ['Owners'],
    }),
    listCmsFiles: build.query<{ files: CmsFileItem[] }, void>({
      query: () => ({ url: '/api/admin/cms', admin: true }),
      providesTags: ['CmsFiles'],
    }),
    getCmsFile: build.query<CmsFileContent, string>({
      query: (file) => ({ url: `/api/admin/cms?file=${encodeURIComponent(file)}`, admin: true }),
      providesTags: (_r, _e, file) => [{ type: 'CmsFile', id: file }],
    }),
    cmsSave: build.mutation<{ message?: string }, { file: string; content: string }>({
      query: (body) => ({ url: '/api/admin/cms', method: 'POST', body, admin: true }),
      invalidatesTags: (_r, _e, { file }) => ['CmsFiles', { type: 'CmsFile', id: file }],
    }),

    // AI actions (stubbed server side until real models exist).
    tailorResume: build.mutation<TailorResult, { data: ResumeData; jobDescription: string }>({
      query: (body) => ({ url: '/api/ai/tailor', method: 'POST', body }),
    }),
    skillMatch: build.mutation<SkillMatchResult, { data: ResumeData; jobDescription: string }>({
      query: (body) => ({ url: '/api/ai/skill-match', method: 'POST', body }),
    }),
  }),
})

export const {
  useGetSessionRoleQuery,
  useSignInMutation,
  useSignOutMutation,
  useGetBlogConfigQuery,
  useListBlogPostsQuery,
  useGetBlogPostQuery,
  useSaveBlogPostMutation,
  useDeleteBlogPostMutation,
  useUploadBlogImageMutation,
  useGetBlogHeadersQuery,
  useGetNotebookConfigQuery,
  useListNotebooksQuery,
  useGetNotebookQuery,
  useImportNotebookMutation,
  useReplaceNotebookMutation,
  useCreateNotebookMutation,
  useSaveNotebookMutation,
  useDeleteNotebookMutation,
  useGetJupyterStatusQuery,
  useGetJupyterSyncStatusQuery,
  usePushToJupyterMutation,
  usePullFromJupyterMutation,
  usePublishNotebookMutation,
  useUnpublishNotebookMutation,
  useGetNotebookHeadersQuery,
  useGetSitesConfigQuery,
  useListSitesQuery,
  useGetSiteQuery,
  useUploadSiteMutation,
  useSaveSiteMutation,
  usePublishSiteMutation,
  useUnpublishSiteMutation,
  useDeleteSiteMutation,
  usePreviewSiteMutation,
  useGetPostEngagementQuery,
  useLazyGetOlderCommentsQuery,
  useToggleLikeMutation,
  useToggleBookmarkMutation,
  useAddCommentMutation,
  useRemoveCommentMutation,
  useGetBookmarksQuery,
  useGetResumeConfigQuery,
  useListResumesQuery,
  useGetResumeQuery,
  useLazyGetResumeQuery,
  useCreateResumeMutation,
  useSaveResumeMutation,
  useDeleteResumeMutation,
  useListApplicationsQuery,
  useLazyListApplicationsQuery,
  useCreateApplicationMutation,
  useUpdateApplicationMutation,
  useDeleteApplicationMutation,
  useCopyResumeMutation,
  useListUsersQuery,
  useAdminSetUserMutation,
  useListOwnersQuery,
  useAdminPurgeOwnerMutation,
  useListCmsFilesQuery,
  useGetCmsFileQuery,
  useCmsSaveMutation,
  useTailorResumeMutation,
  useSkillMatchMutation,
} = api

/** URL of the `.ipynb` download of a notebook (a plain link or navigation, not an RTK Query call). */
export const notebookExportUrl = (id: string): string => `/api/notebooks/${id}/export`
