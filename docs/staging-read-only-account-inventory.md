# GigLink staging read-only account inventory

This workflow supports the Delivery 1 legacy-account audit when the owner's
Linux computer is unavailable.

## Safety properties

- Manual dispatch only; the confirmation input must be checked.
- Runs only from `security/otp-secret-hardening`.
- Uses GitHub OIDC / Google Workload Identity Federation; no service-account
  JSON key is stored in GitHub.
- Explicitly pins all Firebase project selectors to
  `giglink-staging-44148` and aborts if any selector differs.
- Uses Firebase Admin SDK reads only. It contains no Firestore writes,
  Auth mutations, migrations, or deployment steps.
- Prints aggregate counts and allowlisted role categories only. It does not
  print user IDs, names, email addresses, phone numbers, profile text, or tokens.
- Reads only the top-level `users`, `trustPassports`,
  `publicTrustPassports`, and `organizations` collections, plus Firebase
  Authentication user-list metadata.

## One-time Google Cloud setup required

An owner with permission to configure Google Cloud IAM must:

1. Create or select a Workload Identity Pool and GitHub OIDC provider.
2. Restrict the provider's attribute condition to this exact GitHub repository
   and the `security/otp-secret-hardening` branch.
3. Create a dedicated service account in the staging project only.
4. Grant only the read permissions needed for Firestore data and Firebase
   Authentication user listing. Do not grant Editor, Owner, or write roles.
5. Allow the GitHub OIDC principal set for this repository/branch to impersonate
   that service account.
6. In the GitHub repository, create an Environment named `staging-audit` and
   add these Environment variables (not secrets):
   - `GCP_WIF_PROVIDER`: full Workload Identity Provider resource name.
   - `GCP_WIF_SERVICE_ACCOUNT`: dedicated service-account email.

The exact IAM permissions should be confirmed against the enabled Firebase
Authentication and Firestore APIs before the first run. Do not use production
service accounts or credentials.

## Running

After the one-time IAM setup, open GitHub Actions, select
`GigLink staging read-only account inventory`, choose
`security/otp-secret-hardening`, check the read-only confirmation, and run it.

Review the aggregate JSON in the workflow logs. Do not enable artifact uploads
or print account-level data. If permissions are insufficient, stop and adjust
only the dedicated staging service account's read-only permissions.

## Cost and scope note

A Firestore collection scan reads each document in the selected collections.
Before running against a large staging dataset, estimate the document count and
applicable Firebase/Google Cloud quotas. This workflow is not scheduled and
does not run on pushes or pull requests.
