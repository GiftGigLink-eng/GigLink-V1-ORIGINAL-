# GigLink identity evidence operations

## Security design

- Browser Firebase Storage access is denied by `storage.rules`. Uploads and reads go through authenticated server endpoints only.
- Applicants may upload one file to their own pending verification. The server verifies ownership and pending state, enforces a 5 MiB limit, checks JPEG/PNG/PDF file signatures, and writes the object with a create-only generation precondition.
- Evidence object names are derived server-side as `identityEvidence/{uid}/{verificationId}/document`. No public ACLs or Firebase download-token URLs are created.
- The reviewer endpoint requires the server-derived CEO claim, rechecks the stored object, streams it as an attachment with `no-store` and `nosniff`, and writes an access audit event.
- Approval requires server-validated evidence and a reviewer inspection attestation. Applicant Firestore verification records are immutable to client updates.
- Evidence retention is 90 days from upload, reset to 90 days after a final review. The purge command removes expired objects and their sensitive metadata while retaining a minimal deletion audit event.

## Staging-only configuration

Identity evidence is deliberately disabled unless the app and server both select the staging project and the exact staging bucket.

Client build environment:
- `VITE_GIGLINK_FIREBASE_TARGET=staging`
- `VITE_GIGLINK_FIREBASE_STAGING_PROJECT_ID=giglink-staging-44148`
- `VITE_GIGLINK_FIREBASE_STAGING_STORAGE_BUCKET=giglink-staging-44148.firebasestorage.app`
- The existing staging API key, auth domain, app ID, and messaging sender ID settings must also be present.

Server environment:
- `GIGLINK_FIREBASE_TARGET=staging`
- `GIGLINK_FIREBASE_PROJECT_ID=giglink-staging-44148`
- `GIGLINK_IDENTITY_STORAGE_BUCKET=giglink-staging-44148.firebasestorage.app`
- If `GCLOUD_PROJECT` is set, it must equal `giglink-staging-44148`.
- The server runtime must have Google Application Default Credentials with least-privilege access to the staging Firestore database and staging Storage bucket. Never place a service-account key in Git or client environment variables.

The staging bucket must first be provisioned in Firebase/Google Cloud. The code intentionally refuses production buckets and refuses an unspecified bucket. No bucket provisioning or live environment change is performed by this PR.

## Rules deployment and verification

After the staging bucket and server credentials are provisioned and checked by the owner, deploy only the security rules to staging:

```sh
firebase deploy --only firestore:rules,storage --project giglink-staging-44148
```

Do not deploy Hosting or production resources as part of this step.

CI runs:
- TypeScript validation
- Identity evidence and authorization unit tests
- Firestore emulator authorization tests
- Storage emulator tests proving browser reads and writes are denied
- Production build

## Retention job

Schedule the following command to run daily in a staging server/cron environment with the same staging-only Firebase target, bucket, and ADC permissions:

```sh
npm run identity-evidence:purge
```

The command processes up to 100 expired records per run; repeated daily runs drain larger backlogs. Do not enable uploads in a live environment until this job is actually scheduled and a deletion run has been verified.

## Release gate

This implementation is staging-only and fail-closed. It is not live until:
1. The exact staging bucket exists and the server has least-privilege ADC access.
2. Storage and Firestore rules are deployed to staging.
3. An end-to-end staging upload, unauthorized access denial, CEO download/audit, review, and retention deletion test is completed.
4. The daily retention job is scheduled and verified.

Production bucket access, production rules, merge, and deployment require separate explicit approval.
