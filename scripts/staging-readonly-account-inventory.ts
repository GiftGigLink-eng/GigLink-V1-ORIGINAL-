/**
 * Read-only, staging-only account inventory for GigLink Delivery 1.
 *
 * Outputs aggregate counts only. Never logs document IDs, names, emails,
 * phone numbers, profile contents, tokens, or credential material.
 *
 * Run only through the manually dispatched staging-audit GitHub workflow.
 */
import { getTargetProjectId, getAdminAuth, getAdminFirestore } from "../src/server/firebaseAdmin";

const STAGING_PROJECT_ID = "giglink-staging-44148";

function assertStagingTarget(): void {
  if (process.env.GIGLINK_FIREBASE_TARGET !== "staging") {
    throw new Error("Refusing to run: GIGLINK_FIREBASE_TARGET must equal staging.");
  }
  if (process.env.GIGLINK_FIREBASE_PROJECT_ID !== STAGING_PROJECT_ID) {
    throw new Error("Refusing to run: GIGLINK_FIREBASE_PROJECT_ID is not the approved staging project.");
  }
  if (process.env.GCLOUD_PROJECT !== STAGING_PROJECT_ID) {
    throw new Error("Refusing to run: GCLOUD_PROJECT is not the approved staging project.");
  }
  if (getTargetProjectId() !== STAGING_PROJECT_ID) {
    throw new Error("Refusing to run: Firebase Admin resolved a non-staging project.");
  }
}

type Counts = Record<string, number>;

function increment(counts: Counts, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function safeCategory(value: unknown, allowed: readonly string[]): string {
  if (typeof value !== "string") return "missing";
  const normalized = value.trim().toLowerCase();
  return allowed.includes(normalized) ? normalized : normalized ? "other" : "missing";
}

async function countCollection(collectionName: string): Promise<number> {
  const snapshot = await getAdminFirestore().collection(collectionName).get();
  return snapshot.size;
}

async function inventoryUsers(): Promise<{
  documents: number;
  primaryPersona: Counts;
  activePersona: Counts;
  activeRole: Counts;
  allowedRoles: Counts;
}> {
  const snapshot = await getAdminFirestore().collection("users").get();
  const primaryPersona: Counts = {};
  const activePersona: Counts = {};
  const activeRole: Counts = {};
  const allowedRoles: Counts = {};

  const personas = ["learner", "partner", "client", "organization_admin", "platform_admin"] as const;
  const roles = ["learner", "partner", "client", "creator", "talent", "enterprise", "admin"] as const;

  for (const doc of snapshot.docs) {
    const data = doc.data();

    increment(primaryPersona, safeCategory(data.primaryPersona, personas));
    increment(activePersona, safeCategory(data.activePersona, personas));
    increment(activeRole, safeCategory(data.activeRole, roles));

    if (Array.isArray(data.allowedRoles)) {
      const uniqueRoles = new Set(
        data.allowedRoles.map((item: unknown) => safeCategory(item, roles)),
      );
      for (const role of uniqueRoles) increment(allowedRoles, role);
    } else {
      increment(allowedRoles, "missing");
    }
  }

  return {
    documents: snapshot.size,
    primaryPersona,
    activePersona,
    activeRole,
    allowedRoles,
  };
}

async function inventoryOrganizations(): Promise<{
  documents: number;
  type: Counts;
  verification: Counts;
  legacyAdminFieldPresence: Counts;
}> {
  const snapshot = await getAdminFirestore().collection("organizations").get();
  const type: Counts = {};
  const verification: Counts = {};
  const legacyAdminFieldPresence: Counts = {};

  for (const doc of snapshot.docs) {
    const data = doc.data();
    increment(type, safeCategory(data.type ?? data.organizationType, ["company", "institution"]));
    increment(
      verification,
      typeof data.isVerified === "boolean"
        ? data.isVerified ? "verified" : "unverified"
        : "missing_or_other",
    );

    const hasAdminUserIds = Array.isArray(data.adminUserIds);
    const hasAdminUids = Array.isArray(data.adminUids);
    const hasOwnerUid = typeof data.ownerUid === "string" && data.ownerUid.length > 0;
    const key = [
      hasAdminUserIds ? "adminUserIds" : "",
      hasAdminUids ? "adminUids" : "",
      hasOwnerUid ? "ownerUid" : "",
    ].filter(Boolean).join("+") || "none";
    increment(legacyAdminFieldPresence, key);
  }

  return {
    documents: snapshot.size,
    type,
    verification,
    legacyAdminFieldPresence,
  };
}

async function countAuthUsers(): Promise<{ total: number; disabled: number }> {
  const auth = getAdminAuth();
  let pageToken: string | undefined;
  let total = 0;
  let disabled = 0;

  do {
    const page = await auth.listUsers(1000, pageToken);
    total += page.users.length;
    disabled += page.users.filter((user) => user.disabled).length;
    pageToken = page.pageToken;
  } while (pageToken);

  return { total, disabled };
}

async function main(): Promise<void> {
  // Validate every project selector before creating a Firebase client.
  assertStagingTarget();

  const [authUsers, users, trustPassports, publicTrustPassports, organizations] =
    await Promise.all([
      countAuthUsers(),
      inventoryUsers(),
      countCollection("trustPassports"),
      countCollection("publicTrustPassports"),
      inventoryOrganizations(),
    ]);

  // Aggregate-only output: no account-level or document-level identifiers.
  console.log(JSON.stringify({
    audit: "giglink-delivery-1-read-only-staging-inventory",
    projectId: STAGING_PROJECT_ID,
    mode: "read-only",
    generatedAt: new Date().toISOString(),
    authUsers,
    users,
    trustPassports,
    publicTrustPassports,
    organizations,
    limitations: [
      "No writes or migrations were performed.",
      "No account-level identifiers or personal profile fields were output.",
      "Only the named top-level collections were inventoried; subcollections were not traversed.",
      "Role buckets are descriptive counts, not automatic migration decisions.",
      "Legacy talent/admin/enterprise records still require careful review before any migration.",
    ],
  }, null, 2));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown audit failure";
  // Error messages only; never dump request objects or credential material.
  console.error("Staging inventory failed:", message);
  process.exitCode = 1;
});
