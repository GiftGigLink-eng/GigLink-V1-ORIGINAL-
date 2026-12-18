/**
 * Read-only, staging-only account inventory for GigLink Delivery 1.
 *
 * Uses Google REST APIs with a short-lived OAuth access token from GitHub OIDC.
 * Does not use Firebase Admin SDK (which is not compatible with this WIF
 * credential flow). Outputs aggregate counts only; never logs account data.
 */

const PROJECT_ID = "giglink-staging-44148";
const API_TOKEN = process.env.GOOGLE_OAUTH_ACCESS_TOKEN;

function assertStagingTarget(): void {
  if (process.env.GIGLINK_FIREBASE_TARGET !== "staging") {
    throw new Error("Refusing to run: target must be staging.");
  }
  if (process.env.GIGLINK_FIREBASE_PROJECT_ID !== PROJECT_ID ||
      process.env.GCLOUD_PROJECT !== PROJECT_ID) {
    throw new Error("Refusing to run: project selectors do not all match the approved staging project.");
  }
  if (!API_TOKEN) throw new Error("Refusing to run: short-lived OAuth token is unavailable.");
}

type Counts = Record<string, number>;
function increment(counts: Counts, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}
function category(value: unknown, allowed: readonly string[]): string {
  if (typeof value !== "string") return "missing";
  const normalized = value.trim().toLowerCase();
  return allowed.includes(normalized) ? normalized : normalized ? "other" : "missing";
}
function stringField(fields: any, key: string): string | undefined {
  const value = fields?.[key];
  return typeof value?.stringValue === "string" ? value.stringValue : undefined;
}
function boolField(fields: any, key: string): boolean | undefined {
  const value = fields?.[key];
  return typeof value?.booleanValue === "boolean" ? value.booleanValue : undefined;
}
function arrayPresent(fields: any, key: string): boolean {
  return Array.isArray(fields?.[key]?.arrayValue?.values);
}
function arrayStrings(fields: any, key: string): string[] | undefined {
  const values = fields?.[key]?.arrayValue?.values;
  if (!Array.isArray(values)) return undefined;
  return values.map((item: any) => item?.stringValue).filter((item: unknown): item is string => typeof item === "string");
}
async function getJson(url: string, source: string): Promise<any> {
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${API_TOKEN}`, Accept: "application/json" },
  });
  if (!response.ok) {
    // Do not print response bodies: they can contain project or account details.
    throw new Error(`${source} request failed with HTTP ${response.status}.`);
  }
  return response.json();
}
async function* firestoreDocuments(collection: string): AsyncGenerator<any> {
  let pageToken: string | undefined;
  do {
    const url = new URL(
      `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}`,
    );
    url.searchParams.set("pageSize", "1000");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const page = await getJson(url.toString(), `Firestore collection "${collection}"`);
    for (const document of page.documents ?? []) yield document;
    pageToken = page.nextPageToken;
  } while (pageToken);
}
async function inventoryUsers(): Promise<any> {
  const primaryPersona: Counts = {};
  const activePersona: Counts = {};
  const activeRole: Counts = {};
  const allowedRoles: Counts = {};
  let documents = 0;
  const personas = ["learner", "partner", "client", "organization_admin", "platform_admin"];
  const roles = ["learner", "partner", "client", "creator", "talent", "enterprise", "admin"];

  for await (const doc of firestoreDocuments("users")) {
    documents++;
    const fields = doc.fields ?? {};
    increment(primaryPersona, category(stringField(fields, "primaryPersona"), personas));
    increment(activePersona, category(stringField(fields, "activePersona"), personas));
    increment(activeRole, category(stringField(fields, "activeRole"), roles));
    const roleList = arrayStrings(fields, "allowedRoles");
    if (!roleList) increment(allowedRoles, "missing");
    else for (const role of new Set(roleList.map((role) => category(role, roles)))) increment(allowedRoles, role);
  }
  return { documents, primaryPersona, activePersona, activeRole, allowedRoles };
}
async function inventoryOrganizations(): Promise<any> {
  const type: Counts = {};
  const verification: Counts = {};
  const legacyAdminFieldPresence: Counts = {};
  let documents = 0;
  for await (const doc of firestoreDocuments("organizations")) {
    documents++;
    const fields = doc.fields ?? {};
    increment(type, category(
      stringField(fields, "type") ?? stringField(fields, "organizationType"),
      ["company", "institution"],
    ));
    // The canonical organization schema and Firestore rules use verifiedStatus.
    // Keep isVerified as a legacy fallback for older documents.
    const verified = boolField(fields, "verifiedStatus") ?? boolField(fields, "isVerified");
    increment(verification, verified === undefined ? "missing_or_other" : verified ? "verified" : "unverified");
    const key = [
      arrayPresent(fields, "adminUserIds") ? "adminUserIds" : "",
      arrayPresent(fields, "adminUids") ? "adminUids" : "",
      stringField(fields, "ownerUid") ? "ownerUid" : "",
    ].filter(Boolean).join("+") || "none";
    increment(legacyAdminFieldPresence, key);
  }
  return { documents, type, verification, legacyAdminFieldPresence };
}
async function inventoryAuthUsers(): Promise<{ total: number; disabled: number }> {
  let pageToken: string | undefined;
  let total = 0;
  let disabled = 0;
  do {
    const url = new URL(`https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:batchGet`);
    url.searchParams.set("maxResults", "1000");
    if (pageToken) url.searchParams.set("nextPageToken", pageToken);
    const page = await getJson(url.toString(), "Firebase Authentication account listing");
    const users = Array.isArray(page.users) ? page.users : [];
    total += users.length;
    disabled += users.filter((user: any) => user.disabled === true).length;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { total, disabled };
}
async function main(): Promise<void> {
  assertStagingTarget();
  const [authUsers, users, trustPassports, publicTrustPassports, organizations] = await Promise.all([
    inventoryAuthUsers(),
    inventoryUsers(),
    (async () => { let n = 0; for await (const _ of firestoreDocuments("trustPassports")) n++; return n; })(),
    (async () => { let n = 0; for await (const _ of firestoreDocuments("publicTrustPassports")) n++; return n; })(),
    inventoryOrganizations(),
  ]);
  console.log(JSON.stringify({
    audit: "giglink-delivery-1-read-only-staging-inventory",
    projectId: PROJECT_ID,
    mode: "read-only",
    generatedAt: new Date().toISOString(),
    authUsers, users, trustPassports, publicTrustPassports, organizations,
    limitations: [
      "No writes, migrations, or deployments were performed.",
      "No account identifiers or personal profile fields were output.",
      "Only the named top-level collections were inventoried; subcollections were not traversed.",
      "Role buckets are descriptive counts, not automatic migration decisions.",
      "Ambiguous legacy roles require manual review before any migration.",
    ],
  }, null, 2));
}
main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown audit failure";
  console.error("Staging inventory failed:", message);
  process.exitCode = 1;
});
