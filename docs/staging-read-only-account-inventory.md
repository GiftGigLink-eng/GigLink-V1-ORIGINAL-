# GigLink staging read-only account inventory

This workflow supports the Delivery 1 legacy-account audit without requiring
the owner's Linux computer.

## Authentication and permissions

The workflow uses GitHub OIDC / Google Workload Identity Federation to obtain a
short-lived OAuth access token. It calls the Firestore and Firebase
Authentication REST APIs directly. It deliberately does not use the Firebase
Admin SDK in this workflow because the Google authentication action documents
a compatibility limitation for WIF credentials with that SDK.

Create a dedicated service account in the staging project only and grant:
- `roles/datastore.viewer` — read-only Firestore data access.
- `roles/firebaseauth.viewer` — read-only Firebase Authentication user listing.

Do not grant Owner, Editor, Firebase Authentication Admin, Datastore User, or
any write-capable role.

## Workload Identity Federation

An owner with permission to configure Google Cloud IAM must:

1. Create/select a Workload Identity Pool and GitHub OIDC provider.
2. Restrict the provider to the exact repository and branch:
   - repository: `GiftGigLink-eng/GigLink-V1-ORIGINAL-`
   - branch: `security/otp-secret-hardening`
3. Use immutable repository/owner IDs in the attribute mapping and condition
   where possible; do not rely solely on a reusable repository name.
4. Create a dedicated service account in project `giglink-staging-44148`.
5. Allow only the restricted GitHub principal to impersonate that service
   account with `roles/iam.workloadIdentityUser`.
6. Enable the IAM, Security Token Service, Service Account Credentials,
   Firestore, and Identity Toolkit APIs if they are not already enabled.
7. In GitHub repository Settings > Environments, create `staging-audit`.
8. Add Environment variables (not secrets):
   - `GCP_WIF_PROVIDER`: full Workload Identity Provider resource name.
   - `GCP_WIF_SERVICE_ACCOUNT`: dedicated service-account email.

The workload identity pool/provider can be created in a separate Google Cloud
project if desired. The service account and data roles must remain in staging.

## Run

After setup and propagation, use GitHub Actions to manually run
`GigLink staging read-only account inventory` on
`security/otp-secret-hardening`, with the read-only confirmation checked.

The output is aggregate counts only. It does not print user IDs, names, emails,
phone numbers, profile text, tokens, or credential material. No artifacts are
uploaded. No writes, migrations, or deployments are included.

## Cost and scope

Firestore collection scans read every document in the named collections.
Estimate collection sizes and applicable quotas before running. This workflow
is manual only; it does not run on pushes, pull requests, or a schedule.
