import { setGlobalOptions } from "firebase-functions/v2";
import { onRequest } from "firebase-functions/v2/https";
import { SITE_SERVER_ACCOUNT } from "./http";

import "./firebase";

setGlobalOptions({ region: "us-central1", maxInstances: 5 });

export const status = onRequest({ invoker: [SITE_SERVER_ACCOUNT] }, (request, response) => {
  response.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    service: "beatrix-backend",
    version: "1.0.0",
  });
});

// Each API is its own function, private to the Next.js server (IAM). Terraform deploys them:
// add every new export to `function_names` in terraform/functions.tf (scripts/check-functions.sh).
export { getConfig } from "./config";
export { resumeList, resumeGet, resumeCreate, resumeSave, resumeDelete } from "./resumes";
export {
  applicationList,
  applicationGet,
  applicationCreate,
  applicationUpdate,
  applicationDelete,
  applicationCreateResume,
} from "./applications";
export { blog } from "./blog";
export { core, resumes, admin } from "./groups";
export { adminListResumeOwners, adminPurgeResumeOwner } from "./resumeAdmin";
export { adminListFiles, adminGetFile, adminSaveFile } from "./admin";
export { sessionCreate, sessionVerify } from "./session";
export { adminListUsers, adminSetUser } from "./users";
