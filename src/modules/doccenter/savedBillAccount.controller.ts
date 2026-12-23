import type { Context } from "hono";
import mongoose from "mongoose";
import DocCenter from "./doccenter.model";
import SavedBillAccount from "./savedBillAccount.model";

const SEED_META_ID = "saved_bill_accounts_seeded_v1";

const normalizeStrings = (values: string[]) =>
  Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const upsertSavedBillAccount = async (name?: string, number?: string) => {
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanNumber = typeof number === "string" ? number.trim() : "";
  if (!cleanName) return null;

  const nameLower = cleanName.toLocaleLowerCase();
  const existing = await SavedBillAccount.findOne({ nameLower });

  if (!existing) {
    return SavedBillAccount.create({
      name: cleanName,
      nameLower,
      numbers: cleanNumber ? [cleanNumber] : [],
    });
  }

  let changed = false;
  if (existing.name !== cleanName) {
    existing.name = cleanName;
    changed = true;
  }
  if (cleanNumber && !existing.numbers.some((n) => n.toLocaleLowerCase() === cleanNumber.toLocaleLowerCase())) {
    existing.numbers = normalizeStrings([...existing.numbers, cleanNumber]);
    changed = true;
  }
  if (changed) {
    await existing.save();
  }
  return existing;
};

const ensureSeededFromDocCenter = async () => {
  const db = mongoose.connection.db;
  if (!db) return;

  const metaCollection = db.collection<{ _id: string; seededAt: Date }>("app_meta");
  const alreadySeeded = await metaCollection.findOne({ _id: SEED_META_ID });
  if (alreadySeeded) return;

  const existingBills = await DocCenter.find({
    documentType: { $in: ["Electricity", "Water"] },
    "metadata.accountName": { $exists: true, $ne: "" },
  })
    .select("metadata.accountName metadata.accountNumber")
    .lean();

  for (const bill of existingBills) {
    const accountName = String(bill?.metadata?.accountName || "").trim();
    const accountNumber = String(bill?.metadata?.accountNumber || "").trim();
    if (accountName) {
      await upsertSavedBillAccount(accountName, accountNumber);
    }
  }

  await metaCollection.updateOne(
    { _id: SEED_META_ID },
    { $setOnInsert: { _id: SEED_META_ID, seededAt: new Date() } },
    { upsert: true }
  );
};

const formatAccountsResponse = async () => {
  const docs = await SavedBillAccount.find().sort({ name: 1 }).lean();
  const names = normalizeStrings(docs.map((d) => d.name));
  const numbers = normalizeStrings(docs.flatMap((d) => d.numbers || []));
  const accounts = docs.flatMap((d) =>
    (d.numbers || []).map((num) => ({
      _id: String(d._id),
      name: d.name,
      number: num,
    }))
  );

  return {
    names,
    numbers,
    accounts,
    items: docs,
  };
};

export const getSavedBillAccounts = async (c: Context) => {
  try {
    await ensureSeededFromDocCenter();
    const payload = await formatAccountsResponse();
    return c.json({ success: true, ...payload }, 200);
  } catch (error: any) {
    console.error("getSavedBillAccounts error:", error);
    return c.json({ error: error.message || "Failed to load saved accounts" }, 500);
  }
};

export const saveBillAccount = async (c: Context) => {
  try {
    const body = await c.req.json();

    if (Array.isArray(body?.accounts)) {
      for (const item of body.accounts) {
        if (item?.name) {
          await upsertSavedBillAccount(String(item.name), item.number ? String(item.number) : undefined);
        }
      }
      if (Array.isArray(body?.names)) {
        for (const n of body.names) {
          if (typeof n === "string" && n.trim()) {
            await upsertSavedBillAccount(n);
          }
        }
      }
    } else {
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const number = typeof body?.number === "string" ? body.number.trim() : "";
      if (!name) {
        return c.json({ error: "Account name is required" }, 400);
      }
      await upsertSavedBillAccount(name, number);
    }

    const payload = await formatAccountsResponse();
    return c.json({ success: true, message: "Saved account updated", ...payload }, 200);
  } catch (error: any) {
    console.error("saveBillAccount error:", error);
    return c.json({ error: error.message || "Failed to save account" }, 500);
  }
};

export const renameSavedBillAccountName = async (c: Context) => {
  try {
    const body = await c.req.json();
    const oldName = typeof body?.oldName === "string" ? body.oldName.trim() : "";
    const newName = typeof body?.newName === "string" ? body.newName.trim() : "";

    if (!oldName || !newName) {
      return c.json({ error: "oldName and newName are required" }, 400);
    }

    const oldLower = oldName.toLocaleLowerCase();
    const newLower = newName.toLocaleLowerCase();

    const oldDoc = await SavedBillAccount.findOne({ nameLower: oldLower });
    const targetDoc = oldLower === newLower ? oldDoc : await SavedBillAccount.findOne({ nameLower: newLower });

    if (oldDoc && targetDoc && String(oldDoc._id) !== String(targetDoc._id)) {
      // Merge into existing target account name
      targetDoc.name = newName;
      targetDoc.numbers = normalizeStrings([...(targetDoc.numbers || []), ...(oldDoc.numbers || [])]);
      await targetDoc.save();
      await SavedBillAccount.findByIdAndDelete(oldDoc._id);
    } else if (oldDoc) {
      oldDoc.name = newName;
      oldDoc.nameLower = newLower;
      await oldDoc.save();
    } else {
      await upsertSavedBillAccount(newName);
    }

    // Update matching DocCenter bills in database
    const matchingBills = await DocCenter.find({
      documentType: { $in: ["Electricity", "Water"] },
      "metadata.accountName": { $regex: `^\\s*${escapeRegex(oldName)}\\s*$`, $options: "i" },
    });

    let updatedBillsCount = 0;
    for (const bill of matchingBills) {
      const nextMeta = { ...(bill.metadata || {}), accountName: newName };
      let nextTitle = bill.title;
      if (bill.title) {
        const titleRegex = new RegExp(`–\\s*${escapeRegex(oldName)}\\s*–`, "i");
        if (titleRegex.test(bill.title)) {
          nextTitle = bill.title.replace(titleRegex, `– ${newName} –`);
        }
      }
      await DocCenter.findByIdAndUpdate(bill._id, {
        $set: {
          title: nextTitle,
          metadata: nextMeta,
        },
      });
      updatedBillsCount++;
    }

    const payload = await formatAccountsResponse();
    return c.json(
      {
        success: true,
        message: "Account name updated",
        updatedBillsCount,
        ...payload,
      },
      200
    );
  } catch (error: any) {
    console.error("renameSavedBillAccountName error:", error);
    return c.json({ error: error.message || "Failed to rename account" }, 500);
  }
};

export const deleteSavedBillAccountName = async (c: Context) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const name = String(body?.name ?? c.req.query("name") ?? "").trim();

    if (!name) {
      return c.json({ error: "Account name is required" }, 400);
    }

    await SavedBillAccount.deleteOne({ nameLower: name.toLocaleLowerCase() });

    const payload = await formatAccountsResponse();
    return c.json({ success: true, message: "Account name deleted", ...payload }, 200);
  } catch (error: any) {
    console.error("deleteSavedBillAccountName error:", error);
    return c.json({ error: error.message || "Failed to delete account" }, 500);
  }
};

export const renameSavedBillAccountNumber = async (c: Context) => {
  try {
    const body = await c.req.json();
    const accountName = typeof body?.accountName === "string" ? body.accountName.trim() : "";
    const oldNumber = typeof body?.oldNumber === "string" ? body.oldNumber.trim() : "";
    const newNumber = typeof body?.newNumber === "string" ? body.newNumber.trim() : "";

    if (!oldNumber || !newNumber) {
      return c.json({ error: "oldNumber and newNumber are required" }, 400);
    }

    const oldNumLower = oldNumber.toLocaleLowerCase();
    const accountFilter = accountName
      ? { nameLower: accountName.toLocaleLowerCase() }
      : { numbers: { $regex: `^${escapeRegex(oldNumber)}$`, $options: "i" } };

    const matchingAccounts = await SavedBillAccount.find(accountFilter);
    if (matchingAccounts.length > 0) {
      for (const acct of matchingAccounts) {
        acct.numbers = normalizeStrings([
          ...(acct.numbers || []).filter((n) => n.toLocaleLowerCase() !== oldNumLower),
          newNumber,
        ]);
        await acct.save();
      }
    } else if (accountName) {
      await upsertSavedBillAccount(accountName, newNumber);
    }

    // Update matching DocCenter bills in database
    const billQuery: any = {
      documentType: { $in: ["Electricity", "Water"] },
      "metadata.accountNumber": { $regex: `^\\s*${escapeRegex(oldNumber)}\\s*$`, $options: "i" },
    };
    if (accountName) {
      billQuery["metadata.accountName"] = {
        $regex: `^\\s*${escapeRegex(accountName)}\\s*$`,
        $options: "i",
      };
    }

    const matchingBills = await DocCenter.find(billQuery);
    let updatedBillsCount = 0;
    for (const bill of matchingBills) {
      await DocCenter.findByIdAndUpdate(bill._id, {
        $set: {
          metadata: { ...(bill.metadata || {}), accountNumber: newNumber },
        },
      });
      updatedBillsCount++;
    }

    const payload = await formatAccountsResponse();
    return c.json(
      {
        success: true,
        message: "Account number updated",
        updatedBillsCount,
        ...payload,
      },
      200
    );
  } catch (error: any) {
    console.error("renameSavedBillAccountNumber error:", error);
    return c.json({ error: error.message || "Failed to update account number" }, 500);
  }
};

export const deleteSavedBillAccountNumber = async (c: Context) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const accountName = String(body?.accountName ?? c.req.query("accountName") ?? "").trim();
    const number = String(body?.number ?? c.req.query("number") ?? "").trim();

    if (!number) {
      return c.json({ error: "Account number is required" }, 400);
    }

    const targetLower = number.toLocaleLowerCase();
    const filter = accountName
      ? { nameLower: accountName.toLocaleLowerCase() }
      : { numbers: { $regex: `^${escapeRegex(number)}$`, $options: "i" } };

    const docs = await SavedBillAccount.find(filter);
    for (const doc of docs) {
      doc.numbers = (doc.numbers || []).filter((n) => n.toLocaleLowerCase() !== targetLower);
      await doc.save();
    }

    const payload = await formatAccountsResponse();
    return c.json({ success: true, message: "Account number deleted", ...payload }, 200);
  } catch (error: any) {
    console.error("deleteSavedBillAccountNumber error:", error);
    return c.json({ error: error.message || "Failed to delete account number" }, 500);
  }
};
