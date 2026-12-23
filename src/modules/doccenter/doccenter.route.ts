import { Hono } from "hono";
import { uploadDocument, getDocuments, getDocumentById, deleteDocument, patchDocument, deleteDocumentFiles } from "./doccenter.controller";
import {
  getSavedBillAccounts,
  saveBillAccount,
  renameSavedBillAccountName,
  deleteSavedBillAccountName,
  renameSavedBillAccountNumber,
  deleteSavedBillAccountNumber,
} from "./savedBillAccount.controller";
import { verifyToken } from "../../middleware/auth.middleware";

const docCenterRoutes = new Hono();

docCenterRoutes.use("*", verifyToken);

docCenterRoutes.post("/", uploadDocument);
docCenterRoutes.get("/", getDocuments);
docCenterRoutes.get("/accounts", getSavedBillAccounts);
docCenterRoutes.post("/accounts", saveBillAccount);
docCenterRoutes.patch("/accounts/name", renameSavedBillAccountName);
docCenterRoutes.delete("/accounts/name", deleteSavedBillAccountName);
docCenterRoutes.patch("/accounts/number", renameSavedBillAccountNumber);
docCenterRoutes.delete("/accounts/number", deleteSavedBillAccountNumber);
docCenterRoutes.get("/:id", getDocumentById);
docCenterRoutes.patch("/:id", patchDocument);
docCenterRoutes.delete("/:id", deleteDocument);
docCenterRoutes.post("/delete-files", deleteDocumentFiles);

export default docCenterRoutes;
