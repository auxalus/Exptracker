import { normalizePhoneNumber } from "./phone.ts";
import type {
  ContactImportPreview,
  ContactRecord,
  ParsedContactCandidate,
  SkippedContactEntry,
} from "./types.ts";

export interface RawImportedContact {
  name: string;
  rawPhone: string;
}

export interface RawContactParseResult {
  format: "csv" | "vcf";
  totalRowsRead: number;
  entries: RawImportedContact[];
  skipped: SkippedContactEntry[];
}

export function detectContactFormat(
  content: string,
  fileName?: string,
): "csv" | "vcf" {
  const lower = (fileName ?? "").trim().toLowerCase();
  if (lower.endsWith(".vcf") || lower.endsWith(".vcard")) {
    return "vcf";
  }
  if (/^\s*BEGIN:VCARD\b/im.test(content)) {
    return "vcf";
  }
  return "csv";
}

function decodeQuotedPrintableUtf8(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    if (
      input[i] === "=" &&
      i + 2 < input.length &&
      /^[0-9A-Fa-f]{2}$/.test(input.slice(i + 1, i + 3))
    ) {
      bytes.push(Number.parseInt(input.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const code = input.charCodeAt(i);
      if (code < 128) {
        bytes.push(code);
      } else {
        const encoded = new TextEncoder().encode(input[i]);
        bytes.push(...encoded);
      }
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(
    new Uint8Array(bytes),
  );
}

function unescapeVCardValue(value: string): string {
  return value
    .replace(/\\n/gi, " ")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .trim();
}

function unfoldVCardLines(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const unfolded: string[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (/^[ \t]/.test(line) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }

  // Merge quoted-printable soft line breaks ("=\n") even without leading whitespace.
  const merged: string[] = [];
  let continuingQp = false;
  for (const line of unfolded) {
    if (continuingQp && merged.length > 0) {
      merged[merged.length - 1] =
        merged[merged.length - 1].slice(0, -1) + line;
      continuingQp = merged[merged.length - 1].endsWith("=");
      continue;
    }

    const colonIdx = line.indexOf(":");
    const header = colonIdx >= 0 ? line.slice(0, colonIdx).toUpperCase() : "";
    const isQp = header.includes("QUOTED-PRINTABLE") && line.endsWith("=");
    merged.push(line);
    continuingQp = isQp;
  }

  return merged;
}

export function parseVCardContacts(rawText: string): RawContactParseResult {
  const lines = unfoldVCardLines(rawText);
  const entries: RawImportedContact[] = [];
  const skipped: SkippedContactEntry[] = [];

  let inCard = false;
  let totalCards = 0;
  let fullName = "";
  let structuredName = "";
  let emailFallback = "";
  let phones: string[] = [];

  function flushCard() {
    const displayName =
      fullName.trim() ||
      structuredName.trim() ||
      emailFallback.trim() ||
      "Unnamed Contact";

    if (phones.length === 0) {
      skipped.push({
        name: displayName,
        rawPhone: "",
        reason: "No phone number in vCard entry.",
      });
      return;
    }

    const seenRaw = new Set<string>();
    for (const phone of phones) {
      const cleaned = phone.replace(/^tel:/i, "").trim();
      if (!cleaned || seenRaw.has(cleaned)) continue;
      seenRaw.add(cleaned);
      entries.push({ name: displayName, rawPhone: cleaned });
    }
  }

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (/^BEGIN:VCARD\b/i.test(trimmed)) {
      inCard = true;
      totalCards += 1;
      fullName = "";
      structuredName = "";
      emailFallback = "";
      phones = [];
      continue;
    }

    if (/^END:VCARD\b/i.test(trimmed)) {
      if (inCard) {
        flushCard();
      }
      inCard = false;
      continue;
    }

    if (!inCard) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx < 0) continue;

    const rawProp = line.slice(0, colonIdx);
    const rawVal = line.slice(colonIdx + 1);
    const propWithoutGroup = rawProp.replace(/^[^.;:]+\./, "");
    const propParts = propWithoutGroup.split(";");
    const propName = propParts[0].trim().toUpperCase();
    const isQuotedPrintable = propParts.some((p) =>
      p.toUpperCase().includes("QUOTED-PRINTABLE"),
    );

    const decoded = isQuotedPrintable
      ? decodeQuotedPrintableUtf8(rawVal)
      : rawVal;

    if (propName === "FN") {
      const candidate = unescapeVCardValue(decoded);
      if (candidate) fullName = candidate;
    } else if (propName === "N") {
      const [family = "", given = "", additional = "", prefix = "", suffix = ""] =
        decoded.split(";").map((part) => unescapeVCardValue(part));
      const joined = [prefix, given, additional, family, suffix]
        .filter(Boolean)
        .join(" ")
        .trim();
      if (joined && !structuredName) structuredName = joined;
    } else if (propName === "EMAIL") {
      const addr = unescapeVCardValue(decoded);
      if (addr && !emailFallback) emailFallback = addr.split("@")[0] ?? "";
    } else if (propName === "TEL") {
      const tel = unescapeVCardValue(decoded);
      if (tel) phones.push(tel);
    }
  }

  // Flush unterminated card if caller pasted partial vCard text
  if (inCard) {
    flushCard();
  }

  return {
    format: "vcf",
    totalRowsRead: totalCards,
    entries,
    skipped,
  };
}

function detectDelimiter(text: string): "," | ";" | "\t" {
  const firstLine =
    text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .find((line) => line.trim() !== "") ?? "";

  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let inQuotes = false;

  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commas += 1;
      else if (ch === ";") semis += 1;
      else if (ch === "\t") tabs += 1;
    }
  }

  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas && semis > tabs) return ";";
  return ",";
}

function parseDelimitedRows(rawText: string, delimiter: string): string[][] {
  const clean = rawText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((value) => value !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((value) => value !== "")) {
    rows.push(row);
  }

  return rows;
}

const KNOWN_HEADER_PATTERN =
  /^(name|full\s*name|display\s*name|contact(\s*name)?|first\s*name|given\s*name|last\s*name|family\s*name|middle\s*name|additional\s*name|nickname|phone.*|mobile.*|tel.*|telephone.*|whatsapp.*|cell.*|primary\s*phone|e-?mail.*)$/i;

export function parseCsvContacts(rawText: string): RawContactParseResult {
  const clean = rawText.replace(/^\uFEFF/, "").trim();
  if (!clean) {
    return { format: "csv", totalRowsRead: 0, entries: [], skipped: [] };
  }

  const delimiter = detectDelimiter(clean);
  const rows = parseDelimitedRows(clean, delimiter);
  if (rows.length === 0) {
    return { format: "csv", totalRowsRead: 0, entries: [], skipped: [] };
  }

  const firstRowMatchesHeader =
    rows[0].some((col) => KNOWN_HEADER_PATTERN.test(col.trim())) &&
    rows[0].every((col) => !/\d{6,}/.test(col));

  const entries: RawImportedContact[] = [];
  const skipped: SkippedContactEntry[] = [];

  if (!firstRowMatchesHeader) {
    // Headerless CSV/TSV: column 0 = name, remaining columns = phone numbers.
    for (const cols of rows) {
      const name = cols[0]?.trim() || "Unnamed Contact";
      const phones = cols
        .slice(1)
        .flatMap((c) => c.split(":::"))
        .map((c) => c.trim())
        .filter(Boolean);

      if (phones.length === 0) {
        skipped.push({
          name,
          rawPhone: "",
          reason: "No phone number found in row.",
        });
        continue;
      }

      for (const phone of phones) {
        entries.push({ name, rawPhone: phone });
      }
    }

    return {
      format: "csv",
      totalRowsRead: rows.length,
      entries,
      skipped,
    };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const dataRows = rows.slice(1);

  const fullNameIdx = headers.findIndex((h) =>
    /^(name|full\s*name|display\s*name|contact(\s*name)?)$/.test(h),
  );
  const firstIdx = headers.findIndex((h) =>
    /^(first\s*name|given\s*name)$/.test(h),
  );
  const middleIdx = headers.findIndex((h) =>
    /^(middle\s*name|additional\s*name)$/.test(h),
  );
  const lastIdx = headers.findIndex((h) =>
    /^(last\s*name|family\s*name)$/.test(h),
  );
  const nickIdx = headers.findIndex((h) => /^nickname$/.test(h));
  const orgIdx = headers.findIndex((h) =>
    /^(organization(\s*name)?|company)$/.test(h),
  );

  const phoneIndices = headers
    .map((h, index) => ({ h, index }))
    .filter(
      ({ h }) =>
        /(phone|mobile|whatsapp|cell|tel|number)/.test(h) &&
        !/(type|label|group|extension|ext)/.test(h),
    )
    .map(({ index }) => index);

  if (phoneIndices.length === 0) {
    throw new Error(
      "Could not detect a phone column in CSV headers (expected e.g. Phone, Mobile, or Google CSV 'Phone 1 - Value').",
    );
  }

  for (const cols of dataRows) {
    const combinedParts = [firstIdx, middleIdx, lastIdx]
      .filter((idx) => idx >= 0)
      .map((idx) => cols[idx]?.trim() ?? "")
      .filter(Boolean);

    const name =
      (fullNameIdx >= 0 ? cols[fullNameIdx]?.trim() : "") ||
      combinedParts.join(" ").trim() ||
      (nickIdx >= 0 ? cols[nickIdx]?.trim() : "") ||
      (orgIdx >= 0 ? cols[orgIdx]?.trim() : "") ||
      "Unnamed Contact";

    const rawPhones = phoneIndices
      .flatMap((idx) => (cols[idx] ?? "").split(":::"))
      .flatMap((chunk) => chunk.split(";"))
      .map((chunk) => chunk.trim())
      .filter(Boolean);

    if (rawPhones.length === 0) {
      skipped.push({
        name,
        rawPhone: "",
        reason: "No phone number in row.",
      });
      continue;
    }

    const seenRaw = new Set<string>();
    for (const rawPhone of rawPhones) {
      if (seenRaw.has(rawPhone)) continue;
      seenRaw.add(rawPhone);
      entries.push({ name, rawPhone });
    }
  }

  return {
    format: "csv",
    totalRowsRead: dataRows.length,
    entries,
    skipped,
  };
}

export function prepareContactImport(
  rawEntries: RawImportedContact[],
  options: {
    format: "csv" | "vcf" | "google";
    totalRowsRead: number;
    defaultCountryCode: string;
    existingContacts: ContactRecord[];
    initialSkipped?: SkippedContactEntry[];
  },
): ContactImportPreview {
  const existingByNormalized = new Map(
    options.existingContacts.map((c) => [c.phoneNormalized, c]),
  );
  const readyByNormalized = new Map<string, ParsedContactCandidate>();
  const skipped: SkippedContactEntry[] = [...(options.initialSkipped ?? [])];

  for (const entry of rawEntries) {
    const cleanName = entry.name.trim() || "Unnamed Contact";
    const cleanPhone = entry.rawPhone.trim();
    if (!cleanPhone) {
      skipped.push({
        name: cleanName,
        rawPhone: "",
        reason: "Missing phone number.",
      });
      continue;
    }

    let phoneNormalized: string;
    try {
      phoneNormalized = normalizePhoneNumber(
        cleanPhone,
        options.defaultCountryCode,
      );
    } catch (error) {
      skipped.push({
        name: cleanName,
        rawPhone: cleanPhone,
        reason:
          error instanceof Error ? error.message : "Invalid phone number.",
      });
      continue;
    }

    const existing = existingByNormalized.get(phoneNormalized);
    const prior = readyByNormalized.get(phoneNormalized);
    if (!prior) {
      readyByNormalized.set(phoneNormalized, {
        name: cleanName,
        phoneNormalized,
        rawPhone: cleanPhone,
        source: options.format,
        alreadyExists: Boolean(existing),
        existingName: existing ? existing.name : null,
      });
    } else if (
      prior.name === "Unnamed Contact" &&
      cleanName !== "Unnamed Contact"
    ) {
      readyByNormalized.set(phoneNormalized, {
        ...prior,
        name: cleanName,
      });
    }
  }

  const ready = Array.from(readyByNormalized.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );

  return {
    format: options.format,
    totalRowsRead: options.totalRowsRead,
    ready,
    skipped,
  };
}
