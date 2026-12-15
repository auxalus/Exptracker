import { NextResponse } from "next/server";

import {
  detectContactFormat,
  parseCsvContacts,
  parseVCardContacts,
  prepareContactImport,
} from "@/lib/contactImport";
import {
  getSettings,
  listContacts,
  updateSettings,
  upsertContactsBulk,
} from "@/lib/db";

export const dynamic = "force-dynamic";

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? "";
    const settings = getSettings();

    let mode: "parse" | "commit" = "parse";
    let rawContent = "";
    let fileName = "";
    let forcedFormat: "csv" | "vcf" | undefined;
    let commitContacts: Array<{ name: string; phone: string }> = [];
    let overwriteExisting = false;
    let markGoogleSynced = false;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const uploaded = formData.get("file");
      if (!(uploaded instanceof File)) {
        return NextResponse.json(
          { error: "Please upload a .vcf or .csv contacts file." },
          { status: 400 },
        );
      }
      if (uploaded.size > MAX_IMPORT_BYTES) {
        return NextResponse.json(
          { error: "Contact file is larger than the 5 MB limit." },
          { status: 400 },
        );
      }

      fileName = uploaded.name;
      rawContent = await uploaded.text();
      const modeField = String(formData.get("mode") ?? "parse");
      mode = modeField === "commit" ? "commit" : "parse";
      overwriteExisting =
        String(formData.get("overwriteExisting") ?? "false") === "true";
    } else {
      const body = (await request.json()) as {
        mode?: "parse" | "commit";
        content?: string;
        fileName?: string;
        format?: "csv" | "vcf";
        contacts?: Array<{ name?: string; phone?: string }>;
        overwriteExisting?: boolean;
        markGoogleSynced?: boolean;
      };

      mode = body.mode === "commit" ? "commit" : "parse";
      overwriteExisting = Boolean(body.overwriteExisting);
      markGoogleSynced = Boolean(body.markGoogleSynced);

      if (mode === "parse") {
        rawContent = body.content ?? "";
        fileName = body.fileName ?? "";
        forcedFormat = body.format;
        if (Buffer.byteLength(rawContent, "utf8") > MAX_IMPORT_BYTES) {
          return NextResponse.json(
            { error: "Contact payload is larger than the 5 MB limit." },
            { status: 400 },
          );
        }
      } else {
        if (!Array.isArray(body.contacts) || body.contacts.length === 0) {
          return NextResponse.json(
            { error: "Select at least one contact to import." },
            { status: 400 },
          );
        }
        commitContacts = body.contacts.map((c) => ({
          name: c.name ?? "",
          phone: c.phone ?? "",
        }));
      }
    }

    if (mode === "parse") {
      if (!rawContent.trim()) {
        return NextResponse.json(
          { error: "The uploaded contact list appears to be empty." },
          { status: 400 },
        );
      }

      const format =
        forcedFormat ?? detectContactFormat(rawContent, fileName);
      const parsed =
        format === "vcf"
          ? parseVCardContacts(rawContent)
          : parseCsvContacts(rawContent);

      const preview = prepareContactImport(parsed.entries, {
        format: parsed.format,
        totalRowsRead: parsed.totalRowsRead,
        defaultCountryCode: settings.defaultCountryCode,
        existingContacts: listContacts(),
        initialSkipped: parsed.skipped,
      });

      return NextResponse.json({ preview });
    }

    if (commitContacts.length === 0) {
      const format =
        forcedFormat ?? detectContactFormat(rawContent, fileName);
      const parsed =
        format === "vcf"
          ? parseVCardContacts(rawContent)
          : parseCsvContacts(rawContent);
      const preview = prepareContactImport(parsed.entries, {
        format: parsed.format,
        totalRowsRead: parsed.totalRowsRead,
        defaultCountryCode: settings.defaultCountryCode,
        existingContacts: listContacts(),
        initialSkipped: parsed.skipped,
      });
      commitContacts = preview.ready.map((c) => ({
        name: c.name,
        phone: c.phoneNormalized,
      }));
    }

    const result = upsertContactsBulk(commitContacts, { overwriteExisting });
    if (markGoogleSynced) {
      updateSettings({ googleLastSyncedAt: new Date().toISOString() });
    }

    return NextResponse.json({ result });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to import contacts.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
