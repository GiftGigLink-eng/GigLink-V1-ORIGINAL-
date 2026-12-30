/**
 * Express Server for GigLink V1
 * Serves Vite middleware in development, hosts advisory AI endpoints,
 * auth OTP endpoints, and authoritative Payments, Escrow & Webhook handlers.
 */

import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { FieldPath } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';
import firebaseConfig from './firebase-applet-config.json';
import { resolveFirebaseApiKey } from './src/lib/firebaseConfig';
import {
  verifyStripeWebhookSignature,
} from './src/server/stripeService';
import { defaultPaymentOrchestrator } from './src/server/payments/PaymentOrchestrator';
import { requirePaymentAuth, VerifiedPaymentUser, verifyPaymentToken } from './src/server/payments/paymentAuth';
import {
  startMilestoneWork,
  submitMilestoneDeliverable as serverSubmitDeliverable,
  reviewMilestoneDeliverable as serverReviewDeliverable,
  MilestoneLifecycleError,
} from './src/server/payments/milestoneLifecycleService';
import {
  serverRecordMilestoneFunded as recordMilestoneFunded,
  serverReserveMilestonePayout as reserveMilestonePayout,
  serverRecordMilestonePaymentReleased as recordMilestonePaymentReleased,
  serverRecordMilestoneRefund as recordMilestoneRefund,
  serverReserveMilestoneRefund as reserveMilestoneRefund,
  serverRecordMilestoneRefundFailure as recordMilestoneRefundFailure,
  serverRecordMilestonePayoutSuccess as recordMilestonePayoutSuccess,
  serverRecordMilestonePayoutFailure as recordMilestonePayoutFailure,
  serverReconcileMilestonePayout as reconcileMilestonePayout,
  serverGetWebhookEventRecord as getWebhookEventRecord,
  serverRecordWebhookEventPermanentFailure as recordWebhookEventPermanentFailure,
  serverGetTalentPayoutAccount as getTalentPayoutAccount,
  serverSetTalentPayoutAccount as setTalentPayoutAccount,
  serverGetContractLedgerRecords as getContractLedgerRecords,
  serverGetContract as getServerContract,
  serverIsOrganizationAdmin,
} from './src/server/payments/serverFinancialLedgerService';
import { getContract, persistContract, getCanonicalContractId } from './src/lib/contractService';
import { Opportunity, OpportunityProposal, GigLinkContract, ContractScopeLock, ContractMilestone } from './src/types';
import {
  getAuthoritativeCeoOverview,
  getAuthoritativeCeoMembers,
  getAuthoritativeCeoFinancials,
  getAuthoritativeCeoActivity,
  getAuthoritativeCeoSystemHealth,
  recordRuntimeAuthFailure,
  recordRuntimeWebhookFailure,
} from './src/server/ceoMetricsService';
import { recomputeAndSyncPublicTrustPassport } from './src/server/serverTrustScoreService';
import { IdentityReviewConflictError, isIdempotentIdentityReview } from './src/server/identityReviewConsistency';
import { getAdminFirestore, getIdentityEvidenceBucket } from './src/server/firebaseAdmin';
import { identityEvidenceObjectPath, identityEvidenceRetentionDeadline, validateIdentityEvidenceBytes } from './src/server/identityEvidence';
import { decodeIdentityReviewQueueCursor, encodeIdentityReviewQueueCursor } from './src/server/identityReviewQueueCursor';
import { isOrganizationAdminMember } from './src/lib/organizationAuthorization';
import { buildSanitizedAiContext } from './src/server/aiContextBuilder';
import { defaultIlAiService } from './src/server/aiService';
import { IlAiGuidanceRequest } from './src/server/aiContextDTOs';
import { handleConfirmFunding } from './src/server/payments/confirmFundingHandler';
import { validatePaystackProductionKeyGuard } from './src/server/payments/PaystackAdapter';
import { isPaymentSandboxDisabled, requireActivePaymentMode } from './src/server/payments/paymentSandboxGuard';
export { handleConfirmFunding, validatePaystackProductionKeyGuard, isPaymentSandboxDisabled };

async function startServer() {
  // Production security guard: fail-closed if Paystack key configuration is invalid in production.
  // Explicit sandbox mode (GIGLINK_ALLOW_SANDBOX_TEST_KEYS=true) allows container startup with a test key
  // ONLY while placing all payment routes and ledger mutations into a fail-closed disabled state.
  // AI Studio environment indicators alone NEVER bypass this guard.
  validatePaystackProductionKeyGuard();

  if (isPaymentSandboxDisabled()) {
    console.warn(
      '[Paystack Security Guard] WARNING: Sandbox mode enabled (GIGLINK_ALLOW_SANDBOX_TEST_KEYS=true) with test key. All payment routes, funding confirmations, payouts, refunds, and financial ledger mutations are disabled fail-closed.'
    );
  }

  const app = express();
  const PORT = 3000;

  // Enforce sandbox payment isolation: block all payment routes fail-closed when sandbox mode is disabled
  app.use('/api/payments', requireActivePaymentMode);

  // IMPORTANT: Stripe Webhook endpoint needs raw body for signature verification
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      const sig = req.headers['stripe-signature'] as string;
      const rawBody = req.body;

      if (!sig) {
        return res.status(400).json({ error: 'Missing stripe-signature header.' });
      }

      const verification = verifyStripeWebhookSignature(rawBody, sig);
      if (!verification.valid || !verification.event) {
        console.warn('[Stripe Webhook] Invalid signature:', verification.error);
        return res.status(400).json({ error: `Webhook Error: ${verification.error}` });
      }

      const event = verification.event;

      // Read-only idempotency check. Never mark an event processed before its
      // business operation commits. Funding events are marked processed atomically
      // with the contract and ledger update inside recordMilestoneFunded().
      const existingEvent = await getWebhookEventRecord(event.id);
      if (existingEvent?.status === 'processed') {
        console.log(`[Stripe Webhook] Duplicate event ignored: ${event.id}`);
        return res.status(200).json({ received: true, status: 'duplicate_ignored' });
      }
      if (existingEvent?.status === 'failed') {
        console.warn(`[Stripe Webhook] Previously rejected event ignored: ${event.id}`);
        return res.status(200).json({ received: true, status: 'permanent_failure_ignored' });
      }

      try {
        switch (event.type) {
          case 'payment_intent.succeeded': {
            const paymentIntent = event.data.object as any;
            const metadata = paymentIntent.metadata || {};
            const contractId = metadata.contractId;
            const milestoneId = metadata.milestoneId;
            const clientId = metadata.clientId;
            const clientName = metadata.clientName || 'Client';

            if (!contractId || !milestoneId || !clientId) {
              const reason = 'Missing contractId, milestoneId, or clientId in Stripe payment metadata.';
              await recordWebhookEventPermanentFailure(event.id, reason, 'stripe', event.type);
              return res.status(200).json({ received: true, status: 'invalid_metadata_ignored' });
            }

            const grossAmount = paymentIntent.amount / 100;
            await recordMilestoneFunded({
              contractId,
              milestoneId,
              payerId: clientId,
              payerName: clientName,
              amount: grossAmount,
              currency: (paymentIntent.currency || 'usd').toUpperCase(),
              paymentIntentId: paymentIntent.id,
              provider: 'stripe',
              eventId: event.id,
            });
            console.log(`[Stripe Webhook] Milestone funded: ${milestoneId} on contract ${contractId}`);
            break;
          }

          case 'charge.refunded': {
            const charge = event.data.object as any;
            console.log(`[Stripe Webhook] Charge refunded: ${charge.id}`);
            break;
          }

          default:
            if ((event.type as string).startsWith('transfer.')) {
              const transfer = event.data.object as any;
              console.log(`[Stripe Webhook] Transfer recorded: ${transfer.id}`);
            } else {
              console.log(`[Stripe Webhook] Unhandled event type: ${event.type}`);
            }
        }

        return res.status(200).json({ received: true });
      } catch (err: any) {
        recordRuntimeWebhookFailure();
        console.error('[Stripe Webhook] Error processing event:', err);
        return res.status(500).json({ error: 'Failed to process webhook event.' });
      }
    }
  );

  // Paystack Webhook endpoint (raw body for HMAC-SHA512 signature verification)
  app.post(
    '/api/payments/paystack-webhook',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      const sig = req.headers['x-paystack-signature'] as string;
      const rawBody = req.body;

      if (!sig) {
        return res.status(400).json({ error: 'Missing x-paystack-signature header.' });
      }

      let adapter;
      try {
        adapter = defaultPaymentOrchestrator.getAdapter('paystack');
      } catch {
        return res.status(500).json({ error: 'Paystack adapter not configured.' });
      }

      const parsed = adapter.parseWebhookEvent(rawBody, sig);
      if (!parsed.valid || !parsed.normalizedEvent) {
        console.warn('[Paystack Webhook] Signature verification failed:', parsed.error);
        return res.status(400).json({ error: `Webhook Error: ${parsed.error}` });
      }

      const event = parsed.normalizedEvent;

      // Webhook Idempotency Check (Read-Only Check without pre-marking as processed)
      const existingEvent = await getWebhookEventRecord(event.eventId);
      if (existingEvent) {
        if (existingEvent.status === 'processed') {
          console.log(`[Paystack Webhook] Duplicate event already processed: ${event.eventId}`);
          return res.status(200).json({ received: true, status: 'duplicate_ignored' });
        }
        if (existingEvent.status === 'failed') {
          console.log(`[Paystack Webhook] Duplicate event previously recorded with fatal validation failure: ${event.eventId}`);
          return res.status(200).json({ received: true, status: 'permanent_failure_ignored' });
        }
      }

      try {
        const contractId = event.contractId;
        const milestoneId = event.milestoneId;

        switch (event.eventType) {
          case 'charge.success': {
            if (!contractId || !milestoneId) {
              const reason = 'Missing contractId or milestoneId in webhook event';
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'missing_identifiers_ignored' });
            }

            const contract = await getContract(contractId);
            if (!contract) {
              const reason = `Contract ${contractId} not found`;
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'contract_not_found_ignored' });
            }

            const milestone = contract.milestones.find((m) => m.id === milestoneId);
            if (!milestone) {
              const reason = `Milestone ${milestoneId} not found on contract ${contractId}`;
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'milestone_not_found_ignored' });
            }

            const expectedCurrency = (milestone.currency || contract.scopeLock.currency || 'USD').toUpperCase();
            if (!event.currency || event.currency.toUpperCase() !== expectedCurrency) {
              const reason = `Currency mismatch or missing: ${event.currency} !== ${expectedCurrency}`;
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'currency_mismatch_ignored' });
            }

            // F-01 Server-Authoritative Required Amount & Underpayment Protection
            const authoritativeRequiredAmount = milestone.requiredFundingAmount || milestone.amount;
            if (typeof authoritativeRequiredAmount !== 'number' || authoritativeRequiredAmount <= 0) {
              const reason = `Invalid milestone required amount for ${milestoneId}`;
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'invalid_milestone_amount_ignored' });
            }

            // Validate provider event amount: must be present, numeric, finite, and positive
            if (
              event.amount === undefined ||
              event.amount === null ||
              typeof event.amount !== 'number' ||
              !Number.isFinite(event.amount) ||
              event.amount <= 0
            ) {
              const reason = `Missing, non-numeric, or non-positive provider amount for ${milestoneId}: ${event.amount}`;
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'invalid_provider_amount_ignored' });
            }

            // Require providerAmount >= authoritativeRequiredFundingAmount
            if (event.amount < authoritativeRequiredAmount) {
              const reason = `Underpayment rejected: received ${event.amount} ${expectedCurrency}, required ${authoritativeRequiredAmount} ${expectedCurrency}`;
              console.warn(`[Paystack Webhook] ${reason}`);
              await recordWebhookEventPermanentFailure(event.eventId, reason, 'paystack', event.eventType);
              return res.status(200).json({ received: true, status: 'underpayment_ignored' });
            }

            // Atomic Funding Coordination:
            // Milestone transition to 'held', deterministic financial ledger write, and webhook event status: 'processed'
            // are committed atomically in a single Firestore transaction.
            const fundResult = await recordMilestoneFunded({
              contractId,
              milestoneId,
              payerId: contract.creatorId,
              payerName: contract.creatorName || 'Client',
              amount: event.amount,
              currency: expectedCurrency,
              paymentProvider: 'paystack',
              providerPaymentReference: event.paymentReference || event.eventId,
              provider: 'paystack',
              eventId: event.eventId,
              eventType: event.eventType,
            });
            console.log(
              `[Paystack Webhook] Milestone funded atomically: ${milestoneId} on contract ${contractId} (isReplay: ${Boolean(
                fundResult.isReplay
              )})`
            );
            break;
          }

          case 'charge.failed': {
            if (contractId && milestoneId) {
              const contract = await getContract(contractId);
              if (contract) {
                const milestone = contract.milestones.find((m) => m.id === milestoneId);
                if (milestone && milestone.paymentState === 'funding_pending') {
                  const mIdx = contract.milestones.findIndex((m) => m.id === milestoneId);
                  contract.milestones[mIdx] = {
                    ...milestone,
                    paymentState: 'funding_failed',
                    updatedAt: new Date().toISOString(),
                  };
                  await persistContract(contract);
                  console.log(`[Paystack Webhook] Milestone funding failed: ${milestoneId}`);
                }
              }
            }
            await recordWebhookEventPermanentFailure(event.eventId, 'Provider charge failed', 'paystack', event.eventType);
            break;
          }

          case 'transfer.success': {
            if (contractId && milestoneId) {
              const contract = await getContract(contractId);
              if (contract) {
                const milestone = contract.milestones.find((m) => m.id === milestoneId);
                const payoutRef = event.paymentReference;
                if (
                  milestone &&
                  payoutRef &&
                  payoutRef === milestone.providerPayoutReference &&
                  (milestone.paymentState === 'held' || milestone.paymentState === 'release_pending')
                ) {
                  await recordMilestonePaymentReleased({
                    contractId,
                    milestoneId,
                    authorizedByUserId: contract.creatorId,
                    providerPayoutReference: payoutRef,
                    paymentProvider: 'paystack',
                  });
                }
                if (milestone && payoutRef && payoutRef === milestone.providerPayoutReference) {
                  await recordMilestonePayoutSuccess({
                    contractId,
                    milestoneId,
                    payoutReference: payoutRef,
                    provider: 'paystack',
                    eventId: event.eventId,
                  });
                  console.log(`[Paystack Webhook] Payout settled: ${milestoneId} on contract ${contractId}`);
                } else {
                  console.warn('[Paystack Webhook] Transfer success did not match a reserved payout reference; no ledger state changed.');
                }
              }
            }
            break;
          }

          case 'transfer.failed':
          case 'transfer.reversed': {
            if (contractId && milestoneId) {
              const contract = await getContract(contractId);
              const milestone = contract?.milestones.find((m) => m.id === milestoneId);
              const payoutRef = event.paymentReference;
              if (milestone && payoutRef && payoutRef === milestone.providerPayoutReference) {
                await recordMilestonePayoutFailure({
                  contractId,
                  milestoneId,
                  payoutReference: payoutRef,
                  reason: `Transfer status: ${event.eventType}`,
                  provider: 'paystack',
                  eventId: event.eventId,
                });
                console.log(`[Paystack Webhook] Payout failed: ${milestoneId} on contract ${contractId}`);
              } else {
                console.warn('[Paystack Webhook] Transfer failure did not match a reserved payout reference; no ledger state changed.');
              }
            }
            break;
          }

          case 'refund.pending':
          case 'refund.processing':
          case 'refund.needs-attention': {
            const refundReference = event.paymentReference;
            if (refundReference) {
              const operationRef = getAdminFirestore().collection('refundOperations').doc(refundReference);
              const operationSnap = await operationRef.get();
              if (operationSnap.exists) {
                const operation = operationSnap.data() || {};
                if (operation.status !== 'processed' && operation.status !== 'failed') {
                  const status = event.eventType === 'refund.needs-attention'
                    ? 'needs_attention'
                    : event.eventType === 'refund.processing' ? 'processing' : 'pending';
                  await operationRef.set({ status, updatedAt: new Date().toISOString() }, { merge: true });
                }
              }
            }
            break;
          }

          case 'refund.processed':
          case 'refund.failed': {
            let refundContractId = contractId;
            let refundMilestoneId = milestoneId;
            const refundReference = event.paymentReference;
            if ((!refundContractId || !refundMilestoneId) && refundReference) {
              const operationSnap = await getAdminFirestore().collection('refundOperations').doc(refundReference).get();
              if (operationSnap.exists) {
                const operation = operationSnap.data() || {};
                refundContractId = operation.contractId;
                refundMilestoneId = operation.milestoneId;
              }
            }
            if (refundContractId && refundMilestoneId && refundReference) {
              if (event.eventType === 'refund.processed') {
                const refundContract = await getServerContract(refundContractId);
                if (refundContract) {
                  await recordMilestoneRefund({
                    contractId: refundContractId,
                    milestoneId: refundMilestoneId,
                    authorizedByUserId: refundContract.creatorId,
                    reason: 'Paystack webhook refund processed',
                    providerRefundReference: refundReference,
                    refundId: refundReference,
                    paymentProvider: 'paystack',
                    provider: 'paystack',
                  });
                }
              } else {
                await recordMilestoneRefundFailure({
                  contractId: refundContractId,
                  milestoneId: refundMilestoneId,
                  providerRefundReference: refundReference,
                  reason: 'Paystack webhook refund.failed',
                });
              }
            } else {
              console.warn('[Paystack Webhook] Refund event did not match a reserved refund operation; no ledger state changed.');
            }
            break;
          }

          default:
            console.log(`[Paystack Webhook] Unhandled event type safely ignored: ${event.eventType}`);
            break;
        }

        return res.status(200).json({ received: true });
      } catch (err: any) {
        recordRuntimeWebhookFailure();
        console.error('[Paystack Webhook] Error processing event:', err);
        return res.status(500).json({ error: 'Failed to process Paystack webhook event.' });
      }
    }
  );

  // Standard JSON body parser for all other endpoints
  app.use(express.json());

  // Healthcheck endpoint
  app.get('/api/health', (req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'GigLink V1 Backend with Payments & Escrow' });
  });


  // Server-authoritative Client proposal award. Proposal discovery and every affected
  // document read occur inside one Admin SDK transaction, so a proposal submitted
  // concurrently cannot escape the rejection sweep.
  app.post('/api/opportunities/accept-proposal', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const callerUid = ((req as any).authenticatedUser as VerifiedPaymentUser).uid;
      const opportunityId = typeof req.body?.opportunityId === 'string' ? req.body.opportunityId.trim() : '';
      const proposalId = typeof req.body?.proposalId === 'string' ? req.body.proposalId.trim() : '';
      if (!opportunityId || !proposalId) {
        return res.status(400).json({ error: 'Missing required parameters: opportunityId and proposalId.' });
      }

      const adminDb = getAdminFirestore();
      const opportunityRef = adminDb.collection('opportunities').doc(opportunityId);
      const now = new Date().toISOString();
      const result = await adminDb.runTransaction(async (transaction) => {
        const opportunitySnapshot = await transaction.get(opportunityRef);
        if (!opportunitySnapshot.exists) {
          const error: any = new Error('Opportunity not found.');
          error.statusCode = 404;
          throw error;
        }
        const opportunity = opportunitySnapshot.data() as Opportunity;
        if (opportunity.creatorId !== callerUid) {
          const error: any = new Error('Unauthorized: Only the opportunity owner can accept a proposal.');
          error.statusCode = 403;
          throw error;
        }
        if (
          opportunity.selectedProposalId ||
          !['open', 'published', 'in_review'].includes(opportunity.status)
        ) {
          const error: any = new Error('This opportunity has already been awarded or is no longer accepting proposals.');
          error.statusCode = 409;
          throw error;
        }

        const proposalsQuery = adminDb.collection('proposals').where('opportunityId', '==', opportunityId);
        const proposalsSnapshot = await transaction.get(proposalsQuery);
        if (proposalsSnapshot.size > 498) {
          const error: any = new Error('This opportunity has too many proposals to safely award in one transaction. Please contact support.');
          error.statusCode = 409;
          throw error;
        }
        const targetSnapshot = proposalsSnapshot.docs.find((snapshot) => snapshot.id === proposalId);
        if (!targetSnapshot) {
          const error: any = new Error('Proposal not found for this opportunity.');
          error.statusCode = 404;
          throw error;
        }
        const proposal = targetSnapshot.data() as OpportunityProposal;
        if (
          proposal.id !== proposalId ||
          proposal.opportunityId !== opportunityId ||
          proposal.creatorId !== opportunity.creatorId
        ) {
          const error: any = new Error('Proposal does not belong to this opportunity.');
          error.statusCode = 400;
          throw error;
        }
        if (!['submitted', 'under_review', 'shortlisted'].includes(proposal.status)) {
          const error: any = new Error(`Cannot accept a proposal in status '${proposal.status}'.`);
          error.statusCode = 409;
          throw error;
        }
        if (!Array.isArray(proposal.proposedMilestones) || proposal.proposedMilestones.length === 0) {
          const error: any = new Error('The selected proposal has no valid milestone scope.');
          error.statusCode = 400;
          throw error;
        }

        const contractId = getCanonicalContractId(opportunity.id, proposal.talentId);
        const contractRef = adminDb.collection('contracts').doc(contractId);
        const existingContract = await transaction.get(contractRef);
        if (existingContract.exists) {
          const error: any = new Error('A contract already exists for this opportunity and talent. Review it before retrying.');
          error.statusCode = 409;
          throw error;
        }

        const milestones: ContractMilestone[] = proposal.proposedMilestones.map((item, index) => ({
          id: `m_${contractId}_${index + 1}`,
          contractId,
          title: item.title,
          description: item.description,
          deliverables: item.deliverables?.length ? item.deliverables : [item.title],
          amount: item.amountUSD,
          currency: opportunity.currency || 'USD',
          dueDate: null,
          status: index === 0 ? 'in_progress' : 'pending',
          reviewState: 'pending_submission',
          revisionAllowance: 2,
          revisionCount: 0,
          paymentState: 'unfunded',
          submission: null,
          reviewHistory: [],
          submittedAt: null,
          reviewedAt: null,
          approvedAt: null,
          createdAt: now,
          updatedAt: now,
        }));
        const scopeLock: ContractScopeLock = {
          title: opportunity.title,
          description: proposal.coverLetter || opportunity.description,
          inclusions: proposal.proposedMilestones.map((item) => item.title),
          exclusions: [
            'Unapproved out-of-scope feature requests',
            'Third-party software or licensing costs without prior written consent',
          ],
          deliverables: proposal.proposedMilestones.flatMap((item) =>
            item.deliverables?.length ? item.deliverables : [item.title]
          ),
          totalAmount: proposal.proposedTotalUSD,
          currency: opportunity.currency || 'USD',
          deadline: opportunity.deadline || null,
          revisionAllowance: 2,
          lockedAt: null,
        };
        const contract: GigLinkContract = {
          id: contractId,
          opportunityId: opportunity.id,
          opportunityTitle: opportunity.title,
          applicationId: `app_${opportunity.id}_${proposal.talentId}`,
          proposalId: proposal.id,
          creatorId: opportunity.creatorId,
          creatorName: opportunity.creatorName || 'Opportunity Creator',
          talentId: proposal.talentId,
          talentName: proposal.talentDisplayName || 'Talent',
          talentEmail: proposal.talentEmail,
          organizationId: opportunity.organizationId || null,
          status: 'draft',
          version: 1,
          scopeLock,
          originalScope: { ...scopeLock },
          milestones,
          changeRequests: [],
          amendmentHistory: [],
          creatorAcceptance: { accepted: false, acceptedAt: null, acceptedByUserId: null, signedName: null },
          talentAcceptance: { accepted: false, acceptedAt: null, acceptedByUserId: null, signedName: null },
          conversationId: `conv_${opportunity.id}_${proposal.talentId}`,
          createdAt: now,
          updatedAt: now,
        };
        const acceptedProposal: OpportunityProposal = {
          ...proposal,
          status: 'accepted',
          contractId,
          updatedAt: now,
        };
        const updatedOpportunity: Opportunity = {
          ...opportunity,
          status: 'in_progress',
          selectedProposalId: proposal.id,
          contractId,
          updatedAt: now,
        };

        // A previously accepted competitor indicates inconsistent state; fail closed.
        if (proposalsSnapshot.docs.some((snapshot) =>
          snapshot.id !== proposalId && snapshot.data().status === 'accepted'
        )) {
          const error: any = new Error('Another proposal is already marked accepted. Please contact support.');
          error.statusCode = 409;
          throw error;
        }

        transaction.create(contractRef, contract);
        transaction.update(targetSnapshot.ref, { status: 'accepted', contractId, updatedAt: now });
        for (const otherSnapshot of proposalsSnapshot.docs) {
          if (otherSnapshot.id === proposalId) continue;
          const other = otherSnapshot.data() as OpportunityProposal;
          if (!['withdrawn', 'rejected'].includes(other.status)) {
            transaction.update(otherSnapshot.ref, {
              status: 'rejected',
              clientFeedback: 'Another proposal was accepted for this opportunity.',
              updatedAt: now,
            });
          }
        }
        transaction.update(opportunityRef, {
          status: 'in_progress',
          selectedProposalId: proposal.id,
          contractId,
          updatedAt: now,
        });
        return { contract, proposal: acceptedProposal, opportunity: updatedOpportunity };
      });

      return res.json({ success: true, ...result });
    } catch (err: any) {
      const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (statusCode === 500) console.error('[Proposal Acceptance] Atomic award failed:', err);
      return res.status(statusCode).json({ error: err?.message || 'Failed to accept proposal.' });
    }
  });


  // Server-authoritative dual-party signature. A transaction prevents simultaneous
  // Client and Learner/Partner signatures from overwriting each other.
  app.post('/api/contracts/:contractId/acceptance', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const callerUid = ((req as any).authenticatedUser as VerifiedPaymentUser).uid;
      const contractId = typeof req.params.contractId === 'string' ? req.params.contractId.trim() : '';
      const signedName = typeof req.body?.signedName === 'string' ? req.body.signedName.trim().slice(0, 120) : '';
      if (!contractId) return res.status(400).json({ error: 'A contract ID is required.' });

      const adminDb = getAdminFirestore();
      const contractRef = adminDb.collection('contracts').doc(contractId);
      const now = new Date().toISOString();
      const updatedContract = await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(contractRef);
        if (!snapshot.exists) {
          const error: any = new Error('Contract not found.');
          error.statusCode = 404;
          throw error;
        }
        const current = snapshot.data() as GigLinkContract;
        const isCreator = current.creatorId === callerUid;
        const isTalent = current.talentId === callerUid;
        if (!isCreator && !isTalent) {
          const error: any = new Error('Unauthorized: Only the designated contract parties may sign.');
          error.statusCode = 403;
          throw error;
        }
        if (current.status === 'completed' || current.status === 'cancelled') {
          const error: any = new Error(`Cannot sign a contract in '${current.status}' status.`);
          error.statusCode = 409;
          throw error;
        }

        const ownAcceptance = isCreator ? current.creatorAcceptance : current.talentAcceptance;
        if (ownAcceptance?.accepted) return current;

        const acceptance = {
          accepted: true,
          acceptedAt: now,
          acceptedByUserId: callerUid,
          signedName: signedName || (isCreator ? current.creatorName || 'Client' : current.talentName || 'Talent'),
        };
        const creatorAcceptance = isCreator ? acceptance : current.creatorAcceptance;
        const talentAcceptance = isTalent ? acceptance : current.talentAcceptance;
        const bothAccepted = Boolean(creatorAcceptance?.accepted && talentAcceptance?.accepted);
        const next = {
          ...current,
          creatorAcceptance,
          talentAcceptance,
          status: bothAccepted ? 'active' : 'pending_acceptance',
          scopeLock: {
            ...current.scopeLock,
            lockedAt: bothAccepted ? current.scopeLock.lockedAt || now : current.scopeLock.lockedAt || null,
          },
          activatedAt: bothAccepted ? current.activatedAt || now : current.activatedAt || null,
          updatedAt: now,
        } as GigLinkContract;

        transaction.update(contractRef, {
          creatorAcceptance,
          talentAcceptance,
          status: next.status,
          scopeLock: next.scopeLock,
          activatedAt: next.activatedAt,
          updatedAt: now,
        });
        return next;
      });
      return res.json({ success: true, contract: updatedContract });
    } catch (err: any) {
      const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (statusCode === 500) console.error('[Contract Acceptance] Signature transaction failed:', err);
      return res.status(statusCode).json({ error: err?.message || 'Failed to record contract signature.' });
    }
  });

  // Idempotent activation endpoint for legacy contracts whose two signatures
  // already exist but whose status was not advanced at signature time.
  app.post('/api/contracts/:contractId/activate', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const callerUid = ((req as any).authenticatedUser as VerifiedPaymentUser).uid;
      const contractId = typeof req.params.contractId === 'string' ? req.params.contractId.trim() : '';
      if (!contractId) return res.status(400).json({ error: 'A contract ID is required.' });

      const adminDb = getAdminFirestore();
      const contractRef = adminDb.collection('contracts').doc(contractId);
      const now = new Date().toISOString();
      const updatedContract = await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(contractRef);
        if (!snapshot.exists) {
          const error: any = new Error('Contract not found.');
          error.statusCode = 404;
          throw error;
        }
        const current = snapshot.data() as GigLinkContract;
        if (current.creatorId !== callerUid && current.talentId !== callerUid) {
          const error: any = new Error('Unauthorized: Only contract parties can activate the contract.');
          error.statusCode = 403;
          throw error;
        }
        if (current.status === 'active') return current;
        if (current.status === 'completed' || current.status === 'cancelled') {
          const error: any = new Error(`Cannot activate a contract in '${current.status}' status.`);
          error.statusCode = 409;
          throw error;
        }
        if (!current.creatorAcceptance?.accepted || !current.talentAcceptance?.accepted) {
          const error: any = new Error('Contract cannot become active until both parties have accepted the terms.');
          error.statusCode = 409;
          throw error;
        }
        const next = {
          ...current,
          status: 'active',
          scopeLock: { ...current.scopeLock, lockedAt: current.scopeLock.lockedAt || now },
          activatedAt: current.activatedAt || now,
          updatedAt: now,
        } as GigLinkContract;
        transaction.update(contractRef, {
          status: 'active',
          scopeLock: next.scopeLock,
          activatedAt: next.activatedAt,
          updatedAt: now,
        });
        return next;
      });
      return res.json({ success: true, contract: updatedContract });
    } catch (err: any) {
      const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (statusCode === 500) console.error('[Contract Activation] Transaction failed:', err);
      return res.status(statusCode).json({ error: err?.message || 'Failed to activate contract.' });
    }
  });


  // Server-authoritative final handover submission. Only the assigned talent may
  // submit, and all milestone approvals are rechecked inside the same transaction.
  app.post('/api/contracts/:contractId/final-handover/submit', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const callerUid = ((req as any).authenticatedUser as VerifiedPaymentUser).uid;
      const callerProfile = await getAdminFirestore().collection('users').doc(callerUid).get();
      if (!callerProfile.exists || callerProfile.data()?.primaryPersona !== 'partner') {
        return res.status(403).json({ error: 'Forbidden: Only accounts with the immutable Partner identity can submit final handover.' });
      }
      const contractId = typeof req.params.contractId === 'string' ? req.params.contractId.trim() : '';
      const body = req.body || {};
      const finalNotes = typeof body.finalNotes === 'string' ? body.finalNotes.trim() : '';
      if (!contractId) return res.status(400).json({ error: 'A contract ID is required.' });
      if (finalNotes.length < 15 || finalNotes.length > 5000) {
        return res.status(400).json({ error: 'Final handover notes must be between 15 and 5,000 characters.' });
      }
      if (typeof body.credentialsHandoverConfirmed !== 'boolean') {
        return res.status(400).json({ error: 'Confirm whether credentials handover is complete or not applicable.' });
      }
      const cleanUrl = (value: unknown, field: string): string | undefined => {
        if (value === undefined || value === null || value === '') return undefined;
        if (typeof value !== 'string' || value.trim().length > 1000) {
          const error: any = new Error(`Invalid ${field}: expected an HTTPS URL of at most 1,000 characters.`);
          error.statusCode = 400;
          throw error;
        }
        let parsed: URL;
        try { parsed = new URL(value.trim()); } catch {
          const error: any = new Error(`Invalid ${field}: malformed URL.`);
          error.statusCode = 400;
          throw error;
        }
        if (parsed.protocol !== 'https:') {
          const error: any = new Error(`Invalid ${field}: only HTTPS URLs are allowed.`);
          error.statusCode = 400;
          throw error;
        }
        return value.trim();
      };
      const finalProjectUrl = cleanUrl(body.finalProjectUrl, 'finalProjectUrl');
      const repoUrl = cleanUrl(body.repoUrl, 'repoUrl');
      const documentationUrl = cleanUrl(body.documentationUrl, 'documentationUrl');
      const assetLinksRaw = body.assetLinks === undefined ? [] : body.assetLinks;
      if (!Array.isArray(assetLinksRaw) || assetLinksRaw.length > 10) {
        return res.status(400).json({ error: 'assetLinks must contain no more than 10 HTTPS URLs.' });
      }
      const assetLinks = Array.from(new Set(assetLinksRaw.map((url: unknown, index: number) =>
        cleanUrl(url, `assetLinks[${index}]`)!
      )));
      const adminDb = getAdminFirestore();
      const contractRef = adminDb.collection('contracts').doc(contractId);
      const now = new Date().toISOString();
      const contract = await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(contractRef);
        if (!snapshot.exists) {
          const error: any = new Error('Contract not found.');
          error.statusCode = 404;
          throw error;
        }
        const current = snapshot.data() as GigLinkContract;
        if (current.talentId !== callerUid) {
          const error: any = new Error('Only the assigned talent may submit final handover.');
          error.statusCode = 403;
          throw error;
        }
        if (current.status !== 'active' || current.disputeStatus === 'open' || current.disputeStatus === 'under_admin_review') {
          const error: any = new Error('Final handover requires an active contract with no open dispute.');
          error.statusCode = 409;
          throw error;
        }
        const allApproved = current.milestones.length > 0 && current.milestones.every((milestone) =>
          milestone.workState === 'approved' || milestone.reviewState === 'approved' || milestone.status === 'completed'
        );
        if (!allApproved) {
          const error: any = new Error('All milestone deliverables must be approved before final handover.');
          error.statusCode = 409;
          throw error;
        }
        if (current.finalHandover?.status === 'accepted') {
          const error: any = new Error('Final handover has already been accepted.');
          error.statusCode = 409;
          throw error;
        }
        const finalHandover = {
          finalProjectUrl,
          repoUrl,
          documentationUrl,
          credentialsHandoverConfirmed: body.credentialsHandoverConfirmed,
          finalNotes,
          assetLinks,
          submittedBy: callerUid,
          submittedAt: now,
          acceptedBy: null,
          acceptedAt: null,
          status: 'submitted' as const,
        };
        transaction.update(contractRef, { finalHandover, updatedAt: now });
        return { ...current, finalHandover, updatedAt: now };
      });
      return res.json({ success: true, contract });
    } catch (err: any) {
      const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (statusCode === 500) console.error('[Final Handover] Submission failed:', err);
      return res.status(statusCode).json({ error: err?.message || 'Failed to submit final handover.' });
    }
  });

  // Server-authoritative Client/verified-Organization-Admin acceptance. Completion
  // and handover acceptance are committed together after rechecking all milestones.
  app.post('/api/contracts/:contractId/final-handover/accept', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const callerUid = ((req as any).authenticatedUser as VerifiedPaymentUser).uid;
      const contractId = typeof req.params.contractId === 'string' ? req.params.contractId.trim() : '';
      if (!contractId) return res.status(400).json({ error: 'A contract ID is required.' });
      const adminDb = getAdminFirestore();
      const contractRef = adminDb.collection('contracts').doc(contractId);
      const now = new Date().toISOString();
      const contract = await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(contractRef);
        if (!snapshot.exists) {
          const error: any = new Error('Contract not found.');
          error.statusCode = 404;
          throw error;
        }
        const current = snapshot.data() as GigLinkContract;
        let authorized = current.creatorId === callerUid;
        if (!authorized && current.organizationId) {
          const orgRef = adminDb.collection('organizations').doc(current.organizationId);
          const orgSnapshot = await transaction.get(orgRef);
          authorized = orgSnapshot.exists && isOrganizationAdminMember(callerUid, orgSnapshot.data());
        }
        if (!authorized) {
          const error: any = new Error('Only the contract Client or a verified Organization Admin may accept final handover.');
          error.statusCode = 403;
          throw error;
        }
        if (current.status !== 'active' || current.disputeStatus === 'open' || current.disputeStatus === 'under_admin_review') {
          const error: any = new Error('Final handover can only be accepted on an active contract with no open dispute.');
          error.statusCode = 409;
          throw error;
        }
        const allApproved = current.milestones.length > 0 && current.milestones.every((milestone) =>
          milestone.workState === 'approved' || milestone.reviewState === 'approved' || milestone.status === 'completed'
        );
        if (!allApproved) {
          const error: any = new Error('All milestones must be approved before accepting final handover.');
          error.statusCode = 409;
          throw error;
        }
        if (!current.finalHandover || current.finalHandover.status !== 'submitted' ||
            current.finalHandover.submittedBy !== current.talentId) {
          const error: any = new Error('The assigned talent has not submitted a valid final handover.');
          error.statusCode = 409;
          throw error;
        }
        const finalHandover = {
          ...current.finalHandover,
          acceptedBy: callerUid,
          acceptedAt: now,
          status: 'accepted' as const,
        };
        transaction.update(contractRef, {
          status: 'completed',
          finalHandover,
          completedAt: now,
          updatedAt: now,
        });
        return { ...current, status: 'completed' as const, finalHandover, completedAt: now, updatedAt: now };
      });
      return res.json({ success: true, contract });
    } catch (err: any) {
      const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      if (statusCode === 500) console.error('[Final Handover] Acceptance failed:', err);
      return res.status(statusCode).json({ error: err?.message || 'Failed to accept final handover.' });
    }
  });

  // Firebase-native email verification. Numeric OTPs are never proof of email ownership.
  app.post('/api/auth/otp/send', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'A valid Firebase sign-in is required.' });
      }

      const caller = await verifyPaymentToken(idToken);
      if (!caller?.uid || !caller.email || !caller.email.includes('@')) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'Invalid or expired authentication token.' });
      }
      if (caller.emailVerified) {
        return res.json({ success: true, alreadyVerified: true, message: 'This email address is already verified.' });
      }

      const firebaseApiKey = resolveFirebaseApiKey(process.env, (firebaseConfig as any)?.apiKey || '');
      if (!firebaseApiKey) {
        return res.status(503).json({ error: 'Email verification is temporarily unavailable.' });
      }

      const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${firebaseApiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken }),
      });
      const responseData: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        const providerCode = responseData?.error?.message;
        if (providerCode === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
          return res.status(429).json({ error: 'Too many verification requests. Please wait before trying again.' });
        }
        return res.status(502).json({ error: 'Firebase could not send the verification email. Please sign in again and retry.' });
      }

      return res.json({
        success: true,
        message: 'Firebase verification link sent. Open the link in your email to verify your address.',
      });
    } catch (err: any) {
      console.error('[Email Verification] Failed to send Firebase verification email:', err);
      return res.status(500).json({ error: 'Failed to send verification email. Please try again.' });
    }
  });

  // Legacy numeric OTP verification is deliberately disabled.
  app.post('/api/auth/otp/verify', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'A valid Firebase sign-in is required.' });
      }

      const caller = await verifyPaymentToken(idToken);
      if (!caller?.uid) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'Invalid or expired authentication token.' });
      }

      return res.status(410).json({
        error: 'Numeric OTP verification is no longer supported. Use the Firebase verification link sent to your account email.',
        code: 'FIREBASE_ACTION_LINK_REQUIRED',
      });
    } catch {
      recordRuntimeAuthFailure();
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }
  });

  // PRIVILEGED CEO / OWNER AUTHORIZATION LAYER (SERVER-AUTHORITATIVE)
  // =========================================================================

  interface VerifiedAuthUser {
    uid: string;
    email: string;
    emailVerified: boolean;
    claims: Record<string, any>;
    isCeo: boolean;
  }

  /**
   * Cryptographically validates Firebase ID tokens server-side using Firebase Admin SDK.
   * Ensures account validity, signature verification, expiration, issuer, audience, and claims authenticity.
   */
  async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedAuthUser | null> {
    return verifyPaymentToken(idToken);
  }

  /**
   * Express middleware to enforce server-authoritative CEO authorization.
   */
  const requireCeoAuthorization = async (req: Request, res: Response, next: express.NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'Unauthorized: Missing or malformed authorization header.' });
      }

      const idToken = authHeader.substring(7).trim();
      if (!idToken) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'Unauthorized: Empty token provided.' });
      }

      const authUser = await verifyFirebaseIdToken(idToken);
      if (!authUser) {
        recordRuntimeAuthFailure();
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
      }

      if (!authUser.isCeo) {
        recordRuntimeAuthFailure();
        return res.status(403).json({ error: 'Forbidden: Account does not have CEO authorization.' });
      }

      (req as any).ceoUser = authUser;
      return next();
    } catch (err) {
      recordRuntimeAuthFailure();
      console.error('[requireCeoAuthorization] Error in middleware:', err);
      return res.status(500).json({ error: 'Internal server error during authorization verification.' });
    }
  };

  // CEO Auth-Check endpoint: validates caller's authorization server-side
  app.get('/api/ceo/auth-check', requireCeoAuthorization, (req: Request, res: Response) => {
    const ceoUser = (req as any).ceoUser as VerifiedAuthUser;
    return res.json({
      isCeo: true,
      uid: ceoUser.uid,
      email: ceoUser.email,
      authorizedAt: new Date().toISOString(),
    });
  });

  // Stage 2: CEO Executive Platform Overview (Strictly READ-ONLY)
  app.get('/api/ceo/overview', requireCeoAuthorization, async (req: Request, res: Response) => {
    try {
      const overview = await getAuthoritativeCeoOverview();
      return res.json(overview);
    } catch (err: any) {
      console.error('[CEO Overview] Failed to fetch platform overview:', err);
      return res.status(500).json({ error: 'Failed to retrieve platform overview metrics.' });
    }
  });

  // Stage 2: CEO Authoritative Member Directory (Strictly READ-ONLY)
  app.get('/api/ceo/members', requireCeoAuthorization, async (req: Request, res: Response) => {
    try {
      const members = await getAuthoritativeCeoMembers();
      return res.json(members);
    } catch (err: any) {
      console.error('[CEO Members] Failed to fetch member directory:', err);
      return res.status(500).json({ error: 'Failed to retrieve member directory.' });
    }
  });

  // Stage 2: CEO Executive Financials & Escrow Ledger (Strictly READ-ONLY)
  app.get('/api/ceo/financials', requireCeoAuthorization, async (req: Request, res: Response) => {
    try {
      const financials = await getAuthoritativeCeoFinancials();
      return res.json(financials);
    } catch (err: any) {
      console.error('[CEO Financials] Failed to fetch platform financials:', err);
      return res.status(500).json({ error: 'Failed to retrieve platform financial metrics.' });
    }
  });

  // Stage 2: CEO Sanitized Platform Activity (Strictly READ-ONLY)
  app.get('/api/ceo/activity', requireCeoAuthorization, async (req: Request, res: Response) => {
    try {
      const activity = await getAuthoritativeCeoActivity();
      return res.json(activity);
    } catch (err: any) {
      console.error('[CEO Activity] Failed to fetch platform activity:', err);
      return res.status(500).json({ error: 'Failed to retrieve platform activity.' });
    }
  });

  // Stage 2: CEO Platform System Health (Strictly READ-ONLY)
  app.get('/api/ceo/system-health', requireCeoAuthorization, async (req: Request, res: Response) => {
    try {
      const health = await getAuthoritativeCeoSystemHealth();
      return res.json(health);
    } catch (err: any) {
      console.error('[CEO System Health] Failed to fetch system health:', err);
      return res.status(500).json({ error: 'Failed to retrieve system health.' });
    }
  });

  // ==========================================
  // PHASE 4: FINANCIAL & PAYMENT API ENDPOINTS
  // ==========================================

  // ==========================================
  // PHASE C-1: HARDENED PROVIDER-NEUTRAL PAYMENT & ESCROW ENDPOINTS
  // ==========================================

  // 1. Initialize Escrow Funding (Client / Org Admin Funds Milestone)
  // Server-authoritative: derives payable amount, currency, and participants from verified contract.
  // Requires cryptographically verified Firebase ID token.
  // Never trusts request body identity fields (clientId, etc.) for authentication.
  app.post('/api/payments/fund-milestone', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const { contractId, milestoneId, preferredProvider } = req.body || {};

      if (!contractId || !milestoneId) {
        return res.status(400).json({ error: 'Missing required contractId or milestoneId parameter.' });
      }

      // Authoritative contract lookup through the Firebase Admin SDK.
      const contract = await getServerContract(contractId);
      if (!contract) {
        return res.status(404).json({ error: `Contract ${contractId} not found.` });
      }

      if (contract.status !== 'active') {
        return res.status(400).json({ error: `Escrow funding is only permitted on active contracts (current: ${contract.status}).` });
      }

      if (contract.disputeStatus === 'open' || contract.disputeStatus === 'under_admin_review') {
        return res.status(400).json({ error: 'Contract is currently in active dispute. Escrow funding is locked.' });
      }

      // Authorization Matrix: client, verified organization admin, or verified platform admin.
      const isVerifiedOrgAdmin = contract.organizationId
        ? await serverIsOrganizationAdmin(callerUid, contract.organizationId)
        : false;
      const isClient = callerUid === contract.creatorId || authUser.isCeo || isVerifiedOrgAdmin;
      if (!isClient) {
        return res.status(403).json({ error: 'Unauthorized: Only the contract Client/Creator or Org Admin can fund milestone escrow.' });
      }

      const milestone = contract.milestones.find((m) => m.id === milestoneId);
      if (!milestone) {
        return res.status(404).json({ error: `Milestone ${milestoneId} not found on contract.` });
      }

      // Idempotency & state guards
      if (milestone.paymentState === 'held') {
        return res.status(400).json({ error: 'Milestone is already fully funded and held in escrow.' });
      }
      if ((milestone.paymentState as string) === 'released' || (milestone.paymentState as string) === 'paid_out') {
        return res.status(400).json({ error: 'Milestone funds have already been released to Talent.' });
      }
      if (milestone.paymentState === 'refunded') {
        return res.status(400).json({ error: 'Milestone has already been refunded.' });
      }

      // Route through Payment Orchestrator (Provider-neutral abstraction)
      const intent = await defaultPaymentOrchestrator.initializeMilestoneEscrow(contract, milestone, {
        preferredProvider: preferredProvider || req.body.provider,
      });

      return res.json({
        success: true,
        providerPaymentReference: intent.providerTransactionReference,
        paymentReference: intent.paymentReference,
        paymentIntentId: intent.providerTransactionReference, // Deprecated compatibility alias
        clientSecret: intent.clientSecret,
        provider: intent.provider,
        amount: intent.grossAmount,
        currency: intent.currency,
        platformFee: intent.platformFee,
        netTalentAmount: intent.partnerAmount,
        mode: intent.provider === 'test' ? 'simulated' : 'live_stripe',
        intent,
      });
    } catch (err: any) {
      console.error('[Payment Orchestrator] Error initializing escrow funding:', err);
      return res.status(500).json({ error: err.message || 'Failed to initialize escrow funding.' });
    }
  });

  // 2. Confirm Escrow Funding (Server/Provider verification only - never client assertion alone)
  app.post('/api/payments/confirm-funding', requirePaymentAuth, handleConfirmFunding);

  // 3. Release Escrow Funds (Server-authoritative settlement to Talent)
  // Protected: Only client or admin. Talent strictly forbidden from releasing their own escrow.
  // Invariant: FUNDED !== RELEASED !== PAID_OUT
  app.post('/api/payments/release-milestone', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const { contractId, milestoneId } = req.body || {};

      if (!contractId || !milestoneId) {
        return res.status(400).json({ error: 'Missing release parameters (contractId, milestoneId).' });
      }

      // Use the Admin SDK contract record; never authorize a payout from client cache data.
      const contract = await getServerContract(contractId);
      if (!contract) {
        return res.status(404).json({ error: `Contract ${contractId} not found.` });
      }

      // Invariant: Talent CANNOT release their own funds
      if (callerUid === contract.talentId && callerUid !== contract.creatorId) {
        return res.status(403).json({ error: 'Unauthorized: Talent cannot release their own escrow funds.' });
      }

      const isVerifiedOrgAdmin = contract.organizationId
        ? await serverIsOrganizationAdmin(callerUid, contract.organizationId)
        : false;
      const isClient = callerUid === contract.creatorId || authUser.isCeo || isVerifiedOrgAdmin;
      if (!isClient) {
        return res.status(403).json({ error: 'Unauthorized: Only the contract Client/Creator or Admin can release escrow funds.' });
      }

      // Step 1: ATOMIC PRE-PAYOUT RESERVATION
      // Atomically transitions milestone from held -> release_pending and establishes a stable, persistent payout reference
      const reservation = await reserveMilestonePayout({
        contractId,
        milestoneId,
        authorizedByUserId: callerUid,
        isPlatformAdmin: authUser.isCeo,
      });

      if (reservation.status === 'already_finalized') {
        const ledgerRecords = await getContractLedgerRecords(contractId);
        const existingLedger = ledgerRecords.find((r) => r.milestoneId === milestoneId && r.type === 'escrow_release');
        return res.json({
          success: true,
          message: 'Milestone is already released and finalized (idempotent replay).',
          milestone: reservation.milestone,
          contract: reservation.contract,
          ledgerRecord: existingLedger || null,
          payoutId: reservation.payoutReference,
          providerPayoutReference: reservation.payoutReference,
        });
      }

      // Check authoritative talent payout account
      const talentAccount = await getTalentPayoutAccount(contract.talentId);

      // Step 2: Trigger provider payout via Payment Orchestrator with the STABLE reserved reference
      const payoutResult = await defaultPaymentOrchestrator.executeMilestonePayout(
        reservation.contract,
        reservation.milestone,
        talentAccount,
        {
          payoutReference: reservation.payoutReference,
          attempt: reservation.milestone.payoutAttempts || 1,
        }
      );

      // Step 3: Handle uncertain outcomes / timeout / pending status
      if (payoutResult.isTimeout || payoutResult.status === 'pending') {
        // Recoverable state: preserve release_pending and stable reference without creating new transfers
        return res.status(202).json({
          success: true,
          pending: true,
          message: payoutResult.error || 'Payout submitted to provider; awaiting settlement verification.',
          milestone: reservation.milestone,
          contract: reservation.contract,
          payoutId: payoutResult.payoutId || reservation.payoutReference,
          providerPayoutReference: reservation.payoutReference,
          provider: payoutResult.provider,
        });
      }

      if (payoutResult.status === 'failed') {
        // Record failure and transition milestone to payout_failed
        await recordMilestonePayoutFailure({
          contractId: contract.id,
          milestoneId: reservation.milestone.id,
          payoutReference: reservation.payoutReference,
          reason: payoutResult.error || 'Provider rejected transfer',
          provider: payoutResult.provider,
        });
        return res.status(400).json({
          error: payoutResult.error || 'Payment provider rejected milestone payout transfer.',
          payoutId: payoutResult.payoutId || reservation.payoutReference,
        });
      }

      // Step 4: ATOMIC RELEASE FINALIZATION
      const releaseResult = await recordMilestonePaymentReleased({
        contractId: contract.id,
        milestoneId: reservation.milestone.id,
        authorizedByUserId: callerUid,
        providerPayoutReference: reservation.payoutReference,
        transferId: payoutResult.payoutId || reservation.payoutReference,
        paymentProvider: payoutResult.provider,
        provider: payoutResult.provider as any,
        isPlatformAdmin: authUser.isCeo,
      });

      // Synchronously record provider-confirmed payout settlement.
      // The server ledger service returns the immutable ledger record; read the
      // contract again to return the committed PAID_OUT state to the client.
      let payoutLedgerRecord: Awaited<ReturnType<typeof recordMilestonePayoutSuccess>> | null = null;
      try {
        payoutLedgerRecord = await recordMilestonePayoutSuccess({
          contractId: contract.id,
          milestoneId: reservation.milestone.id,
          payoutReference: reservation.payoutReference,
          provider: payoutResult.provider,
        });
      } catch (succErr) {
        console.warn('[Release] Payout success settlement will be confirmed via webhook:', succErr);
      }

      const payoutFinalContract = payoutLedgerRecord ? await getServerContract(contract.id) : null;
      const payoutFinalMilestone = payoutFinalContract?.milestones.find((item) => item.id === reservation.milestone.id);

      return res.json({
        success: true,
        message: payoutLedgerRecord ? 'Milestone payout confirmed as settled.' : 'Milestone payout is awaiting settlement confirmation.',
        milestone: payoutFinalMilestone || releaseResult.milestone,
        contract: payoutFinalContract || releaseResult.contract,
        ledgerRecord: releaseResult.ledgerRecord,
        payoutLedgerRecord: payoutLedgerRecord || null,
        payoutId: payoutResult.payoutId || reservation.payoutReference,
        providerPayoutReference: reservation.payoutReference,
        provider: payoutResult.provider,
      });
    } catch (err: any) {
      console.error('[Payment Orchestrator] Error releasing milestone funds:', err);
      return res.status(400).json({ error: err.message || 'Failed to release escrow funds.' });
    }
  });

  // Reconcile uncertain payout outcomes using verified provider status
  app.post('/api/payments/reconcile-payout', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const { contractId, milestoneId } = req.body || {};

      if (!contractId || !milestoneId) {
        return res.status(400).json({ error: 'Missing required contractId or milestoneId.' });
      }

      const contract = await getContract(contractId);
      if (!contract) {
        return res.status(404).json({ error: `Contract ${contractId} not found.` });
      }

      const isVerifiedOrgAdmin = contract.organizationId
        ? await serverIsOrganizationAdmin(callerUid, contract.organizationId)
        : false;
      const isParticipant =
        callerUid === contract.creatorId ||
        callerUid === contract.talentId ||
        authUser.isCeo ||
        isVerifiedOrgAdmin;
      if (!isParticipant) {
        return res.status(403).json({ error: 'Unauthorized to reconcile payout for this contract.' });
      }

      // Provider selection comes from the server-stored milestone payment record,
      // never from a client-supplied provider override.
      const result = await reconcileMilestonePayout({
        contractId,
        milestoneId,
      });

      return res.json({
        success: true,
        status: result.status,
        contract: result.contract,
        milestone: result.milestone,
        ledgerRecord: result.ledgerRecord || null,
      });
    } catch (err: any) {
      console.error('[Payment Orchestrator] Error reconciling payout:', err);
      return res.status(500).json({ error: err.message || 'Failed to reconcile payout.' });
    }
  });

  // 4. Process Escrow Refund (Client or Admin requested refund of held funds)
  app.post('/api/payments/refund-milestone', requirePaymentAuth, async (req: Request, res: Response) => {
    let reservation: Awaited<ReturnType<typeof reserveMilestoneRefund>> | null = null;
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const { contractId, milestoneId, reason } = req.body || {};
      if (!contractId || !milestoneId) return res.status(400).json({ error: 'Missing refund parameters (contractId, milestoneId).' });

      const contract = await getServerContract(contractId);
      if (!contract) return res.status(404).json({ error: `Contract ${contractId} not found.` });
      const isVerifiedOrgAdmin = contract.organizationId
        ? await serverIsOrganizationAdmin(callerUid, contract.organizationId)
        : false;
      const isClient = callerUid === contract.creatorId || authUser.isCeo || isVerifiedOrgAdmin;
      if (!isClient) return res.status(403).json({ error: 'Unauthorized: Only the client or platform admin can authorize a refund.' });

      const milestone = contract.milestones.find((item) => item.id === milestoneId);
      if (!milestone) return res.status(404).json({ error: `Milestone ${milestoneId} not found.` });

      const refundProvider = milestone.paymentProvider ||
        (milestone.providerPaymentReference?.startsWith('pstk_') ? 'paystack' : 'stripe');
      if (refundProvider !== 'paystack') {
        return res.status(501).json({
          error: `Refunds for the original ${refundProvider} payment provider are not enabled. No refund operation was reserved.`,
        });
      }

      reservation = await reserveMilestoneRefund({
        contractId: contract.id,
        milestoneId: milestone.id,
        authorizedByUserId: callerUid,
        isPlatformAdmin: authUser.isCeo,
      });
      if (reservation.status === 'already_finalized') {
        return res.json({
          success: true,
          status: 'succeeded',
          message: 'This milestone refund has already been confirmed.',
          milestone: reservation.milestone,
          contract: reservation.contract,
          providerRefundReference: reservation.refundReference,
        });
      }

      const refundResult = await defaultPaymentOrchestrator.executeMilestoneRefund(
        reservation.contract,
        reservation.milestone,
        reason,
        { preferredProvider: refundProvider, refundReference: reservation.refundReference }
      );

      if (refundResult.status === 'succeeded') {
        const recorded = await recordMilestoneRefund({
          contractId: contract.id,
          milestoneId: milestone.id,
          authorizedByUserId: callerUid,
          reason,
          providerRefundReference: reservation.refundReference,
          refundId: reservation.refundReference,
          paymentProvider: refundResult.provider,
          provider: refundResult.provider as any,
          isPlatformAdmin: authUser.isCeo,
        });
        return res.json({
          success: true,
          status: 'succeeded',
          message: 'Milestone refund confirmed by the payment provider.',
          milestone: recorded.milestone,
          contract: recorded.contract,
          ledgerRecord: recorded.ledgerRecord,
          providerRefundReference: reservation.refundReference,
          provider: refundResult.provider,
        });
      }

      if (refundResult.status === 'failed') {
        const failed = await recordMilestoneRefundFailure({
          contractId: contract.id,
          milestoneId: milestone.id,
          providerRefundReference: reservation.refundReference,
          reason: 'Paystack confirmed that the refund failed.',
        });
        return res.json({
          success: true,
          status: 'failed',
          error: 'The payment provider confirmed that the refund failed. Funds remain held.',
          milestone: failed.milestone,
          contract: failed.contract,
          providerRefundReference: reservation.refundReference,
        });
      }

      return res.status(202).json({
        success: true,
        status: 'pending',
        message: 'Refund request submitted. Waiting for payment-provider confirmation.',
        milestone: reservation.milestone,
        contract: reservation.contract,
        providerRefundReference: reservation.refundReference,
        provider: refundResult.provider,
      });
    } catch (err: any) {
      console.error('[Payment Orchestrator] Refund status remains pending provider reconciliation:', err);
      if (reservation) {
        return res.status(202).json({
          success: true,
          status: 'pending',
          message: 'Refund status is being reconciled. Do not submit a new refund operation.',
          milestone: reservation.milestone,
          contract: reservation.contract,
          providerRefundReference: reservation.refundReference,
        });
      }
      return res.status(400).json({ error: err.message || 'Failed to reserve refund.' });
    }
  });

  // 5. Talent Payout Account Setup (Server-Authoritative)
  // Protected: Only authenticated user can configure their own payout account.
  // Never trusts req.body.userId for authentication.
  app.post('/api/payments/payout-account', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const {
        userId,
        country = 'US',
        defaultCurrency = 'USD',
        provider = 'stripe',
        accountNumber,
        bankCode,
        accountName,
      } = req.body || {};

      // Payout accounts are available only to verified Partner identities.
      // Read the immutable persona from the server-owned profile, never request data.
      const callerProfile = await getAdminFirestore().collection('users').doc(callerUid).get();
      if (!callerProfile.exists || callerProfile.data()?.primaryPersona !== 'partner') {
        return res.status(403).json({ error: 'Forbidden: Only accounts with the immutable Partner identity can configure a payout account.' });
      }

      // Invariant: One partner cannot assign another partner's payout account
      if (userId && userId !== callerUid) {
        return res.status(403).json({
          error: 'Unauthorized: You can only configure or update your own talent payout account.',
        });
      }

      // Validate required provider parameters for Paystack (fail closed, no dummy defaults)
      if (provider === 'paystack') {
        if (!accountNumber || typeof accountNumber !== 'string' || !accountNumber.trim()) {
          return res.status(400).json({ error: 'Missing required payout parameter: accountNumber.' });
        }
        if (!bankCode || typeof bankCode !== 'string' || !bankCode.trim()) {
          return res.status(400).json({ error: 'Missing required payout parameter: bankCode.' });
        }
        if (!accountName || typeof accountName !== 'string' || !accountName.trim()) {
          return res.status(400).json({ error: 'Missing required payout parameter: accountName.' });
        }
      }

      // Server-authoritative setup through Payment Orchestrator
      const account = await defaultPaymentOrchestrator.createPayoutAccount(
        {
          userId: callerUid,
          country: String(country).toUpperCase(),
          currency: String(defaultCurrency).toUpperCase(),
          accountNumber: accountNumber ? String(accountNumber).trim() : undefined,
          bankCode: bankCode ? String(bankCode).trim() : undefined,
          accountName: accountName ? String(accountName).trim() : undefined,
        },
        provider
      );

      // Persist server-authoritative account metadata (does not persist raw bank credentials)
      const savedAccount = await setTalentPayoutAccount(account);

      return res.json({
        success: true,
        account: savedAccount,
      });
    } catch (err: any) {
      console.error('[Payment Orchestrator] Error configuring payout account:', err);
      return res.status(500).json({ error: err.message || 'Failed to configure payout account.' });
    }
  });

  // =========================================================================
  // 6. C-2B-1: Server-Authoritative Milestone Lifecycle Endpoints
  // =========================================================================

  // 6A. Start Milestone Work (Partner only, funded & predecessor approved)
  app.post('/api/contracts/milestones/start', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const { contractId, milestoneId, idempotencyKey } = req.body || {};

      if (!contractId || !milestoneId) {
        return res.status(400).json({ error: 'Missing required parameters: contractId, milestoneId.' });
      }

      // Read the immutable primary identity from the server-owned user profile.
      // Never trust activePersona or a persona supplied by the client request.
      const callerProfile = await getAdminFirestore().collection('users').doc(callerUid).get();
      if (!callerProfile.exists || callerProfile.data()?.primaryPersona !== 'partner') {
        return res.status(403).json({ error: 'Forbidden: Only accounts with the immutable Partner identity can start milestone work.' });
      }

      const result = await startMilestoneWork({
        contractId,
        milestoneId,
        callerUid,
        callerPrimaryPersona: 'partner',
        idempotencyKey,
      });

      return res.json({
        success: true,
        message: 'Milestone work successfully started.',
        contract: result.contract,
        milestone: result.milestone,
      });
    } catch (err: any) {
      const statusCode = err instanceof MilestoneLifecycleError ? err.statusCode : 500;
      return res.status(statusCode).json({ error: err.message || 'Failed to start milestone work.' });
    }
  });

  // 6B. Submit Milestone Deliverable (Partner only, versioned archive)
  app.post('/api/contracts/milestones/submit', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const {
        contractId,
        milestoneId,
        deliveryNote,
        demoUrl,
        repoUrl,
        figmaUrl,
        additionalLinks,
        evidenceFiles,
        idempotencyKey,
      } = req.body || {};

      if (!contractId || !milestoneId) {
        return res.status(400).json({ error: 'Missing required parameters: contractId, milestoneId.' });
      }

      // Read the immutable primary identity from the server-owned user profile.
      // Never trust activePersona or a persona supplied by the client request.
      const callerProfile = await getAdminFirestore().collection('users').doc(callerUid).get();
      if (!callerProfile.exists || callerProfile.data()?.primaryPersona !== 'partner') {
        return res.status(403).json({ error: 'Forbidden: Only accounts with the immutable Partner identity can submit milestone deliverables.' });
      }

      const result = await serverSubmitDeliverable({
        contractId,
        milestoneId,
        callerUid,
        callerPrimaryPersona: 'partner',
        deliveryNote,
        demoUrl,
        repoUrl,
        figmaUrl,
        additionalLinks,
        evidenceFiles,
        idempotencyKey,
      });

      return res.json({
        success: true,
        message: `Milestone deliverable version ${result.submissionVersion} submitted for review.`,
        contract: result.contract,
        milestone: result.milestone,
        submissionVersion: result.submissionVersion,
      });
    } catch (err: any) {
      const statusCode = err instanceof MilestoneLifecycleError ? err.statusCode : 500;
      return res.status(statusCode).json({ error: err.message || 'Failed to submit milestone deliverable.' });
    }
  });

  // 6C. Review Milestone Deliverable (Client or Org Admin only)
  app.post('/api/contracts/milestones/review', requirePaymentAuth, async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authenticatedUser as VerifiedPaymentUser;
      const callerUid = authUser.uid;
      const { contractId, milestoneId, decision, feedback, idempotencyKey } = req.body || {};

      if (!contractId || !milestoneId || !decision) {
        return res.status(400).json({ error: 'Missing required parameters: contractId, milestoneId, decision.' });
      }

      const contract = await getServerContract(contractId);
      if (!contract) {
        return res.status(404).json({ error: `Contract ${contractId} not found.` });
      }
      const isVerifiedOrgAdmin = contract.organizationId
        ? await serverIsOrganizationAdmin(callerUid, contract.organizationId)
        : false;

      const result = await serverReviewDeliverable({
        contractId,
        milestoneId,
        callerUid,
        decision,
        feedback,
        userIsOrgAdmin: isVerifiedOrgAdmin,
        idempotencyKey,
      });

      return res.json({
        success: true,
        message: `Milestone deliverable review decision '${decision}' successfully recorded.`,
        contract: result.contract,
        milestone: result.milestone,
        decision: result.decision,
      });
    } catch (err: any) {
      const statusCode = err instanceof MilestoneLifecycleError ? err.statusCode : 500;
      return res.status(statusCode).json({ error: err.message || 'Failed to record milestone review decision.' });
    }
  });

  // 8. Server-Authoritative Trust Score & Projection Recalculation
  app.post('/api/trust-passport/recalculate', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing or malformed authorization token.' });
      }

      const idToken = authHeader.substring(7).trim();
      const verifiedUser = await verifyFirebaseIdToken(idToken);
      if (!verifiedUser) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token.' });
      }

      const targetUid = (req.body?.targetUid || verifiedUser.uid).trim();

      // Only self or CEO/admin can recalculate
      if (targetUid !== verifiedUser.uid && !verifiedUser.isCeo) {
        return res.status(403).json({ error: 'Forbidden: You can only recalculate your own Trust Passport.' });
      }

      const result = await recomputeAndSyncPublicTrustPassport(
        targetUid,
        verifiedUser.uid,
        verifiedUser.emailVerified
      );

      return res.json(result);
    } catch (err: any) {
      console.error('[Trust Score Sync] Error recalculating trust passport:', err);
      return res.status(500).json({ error: err.message || 'Failed to recalculate Trust Passport.' });
    }
  });

  // Identity evidence upload is server-mediated: browser Storage reads/writes are denied.
  app.post(
    '/api/verifications/upload-evidence',
    express.raw({ type: ['image/jpeg', 'image/png', 'application/pdf'], limit: '5mb' }),
    async (req: Request, res: Response) => {
      let uploadedObject: any = null;
      let committed = false;
      try {
        const authHeader = req.headers.authorization;
        if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required.' });
        const verifiedUser = await verifyFirebaseIdToken(authHeader.substring(7).trim());
        if (!verifiedUser) return res.status(401).json({ error: 'Invalid or expired authentication token.' });

        const verificationId = typeof req.query.verificationId === 'string' ? req.query.verificationId.trim() : '';
        if (!/^[A-Za-z0-9_-]{1,150}$/.test(verificationId)) return res.status(400).json({ error: 'Invalid verification identifier.' });
        if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: 'Upload must be a JPEG, PNG, or PDF file.' });

        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const bytes = req.body as Buffer;
        const validation = validateIdentityEvidenceBytes(bytes, contentType);
        if (!validation.valid) return res.status(400).json({ error: validation.reason });

        const adminDb = getAdminFirestore();
        const verificationRef = adminDb.collection('verifications').doc(verificationId);
        const snapshot = await verificationRef.get();
        if (!snapshot.exists) return res.status(404).json({ error: 'Verification submission not found.' });
        const record = snapshot.data() || {};
        if (record.userId !== verifiedUser.uid) return res.status(403).json({ error: 'You can only attach evidence to your own submission.' });
        if (record.status !== 'pending') return res.status(409).json({ error: 'Evidence can only be attached to a pending submission.' });
        if (record.evidenceObjectPath || record.evidenceVerified === true) {
          return res.status(409).json({ error: 'Identity evidence is already attached to this submission.' });
        }

        const objectPath = identityEvidenceObjectPath(verifiedUser.uid, verificationId);
        const file = getIdentityEvidenceBucket().file(objectPath);
        await file.save(bytes, {
          resumable: false,
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: {
            contentType,
            cacheControl: 'private, no-store, max-age=0',
          },
        });
        uploadedObject = file;

        const now = new Date().toISOString();
        await adminDb.runTransaction(async (transaction: any) => {
          const current = await transaction.get(verificationRef);
          const data = current.data() || {};
          if (!current.exists || data.userId !== verifiedUser.uid || data.status !== 'pending' || data.evidenceObjectPath) {
            throw new Error('Verification submission is no longer eligible for evidence attachment.');
          }
          transaction.update(verificationRef, {
            evidenceObjectPath: objectPath,
            evidenceContentType: contentType,
            evidenceSizeBytes: bytes.byteLength,
            evidenceUploadedAt: now,
            evidenceVerified: true,
            evidenceVerifiedAt: now,
            evidenceRetentionUntil: identityEvidenceRetentionDeadline(new Date(now)),
          });
        });
        committed = true;

        try {
          await adminDb.collection('identityEvidenceAudit').add({
            event: 'evidence_uploaded_and_validated',
            verificationId,
            subjectUserId: verifiedUser.uid,
            actorUid: verifiedUser.uid,
            createdAt: now,
          });
        } catch (auditError: any) {
          console.error('[Identity Evidence] Audit write failed:', auditError?.message || 'unknown error');
        }
        return res.status(201).json({ success: true, evidenceAttached: true });
      } catch (err: any) {
        if (uploadedObject && !committed) {
          try { await uploadedObject.delete({ ignoreNotFound: true }); } catch { /* preserve the original failure */ }
        }
        if (err?.code === 412 || err?.code === 409) {
          return res.status(409).json({ error: 'Evidence already exists for this verification submission.' });
        }
        console.error('[Identity Evidence] Upload failed:', err?.message || 'unknown error');
        return res.status(500).json({ error: 'Unable to securely upload and validate identity evidence.' });
      }
    }
  );

  // CEO-only evidence retrieval. Never issue public or long-lived download URLs.
  app.get('/api/verifications/:verificationId/evidence', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required.' });
      const verifiedUser = await verifyFirebaseIdToken(authHeader.substring(7).trim());
      if (!verifiedUser) return res.status(401).json({ error: 'Invalid or expired authentication token.' });
      if (!verifiedUser.isCeo) return res.status(403).json({ error: 'CEO authorization required.' });

      const verificationId = String(req.params.verificationId || '');
      if (!/^[A-Za-z0-9_-]{1,150}$/.test(verificationId)) return res.status(400).json({ error: 'Invalid verification identifier.' });
      const adminDb = getAdminFirestore();
      const snapshot = await adminDb.collection('verifications').doc(verificationId).get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Verification submission not found.' });
      const record = snapshot.data() || {};
      const expectedPath = identityEvidenceObjectPath(String(record.userId || ''), verificationId);
      if (record.evidenceVerified !== true || record.evidenceObjectPath !== expectedPath) {
        return res.status(404).json({ error: 'Verified identity evidence is not attached.' });
      }

      const file = getIdentityEvidenceBucket().file(expectedPath);
      const [exists] = await file.exists();
      if (!exists) return res.status(404).json({ error: 'Identity evidence file is unavailable.' });
      const [metadata] = await file.getMetadata();
      const [bytes] = await file.download();
      const validation = validateIdentityEvidenceBytes(bytes, metadata.contentType);
      if (!validation.valid) return res.status(409).json({ error: 'Stored evidence failed integrity validation.' });

      await adminDb.collection('identityEvidenceAudit').add({
        event: 'evidence_accessed',
        verificationId,
        subjectUserId: record.userId,
        actorUid: verifiedUser.uid,
        createdAt: new Date().toISOString(),
      });
      res.setHeader('Content-Type', metadata.contentType);
      res.setHeader('Content-Length', String(bytes.byteLength));
      res.setHeader('Content-Disposition', `attachment; filename="identity-evidence-${verificationId}"`);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(bytes);
    } catch (err: any) {
      console.error('[Identity Evidence] Retrieval failed:', err?.message || 'unknown error');
      return res.status(500).json({ error: 'Unable to retrieve identity evidence.' });
    }
  });

  // 8A. Server-authorized identity review queue. Never expose identity evidence or full document numbers.
  app.get('/api/verifications/review-queue', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing or malformed authorization token.' });
      }
      const verifiedUser = await verifyFirebaseIdToken(authHeader.substring(7).trim());
      if (!verifiedUser) return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token.' });
      if (!verifiedUser.isCeo) return res.status(403).json({ error: 'Forbidden: CEO authorization required.' });

      const adminDb = getAdminFirestore();
      const verifications = adminDb.collection('verifications');
      const pageSize = 50;
      const cursorState = decodeIdentityReviewQueueCursor(req.query.cursor);
      if (!cursorState) {
        return res.status(400).json({ error: 'Invalid review queue cursor.' });
      }

      const loadStream = async (statusField: string, statusValue: string, cursorId?: string) => {
        if (cursorId === null) return { docs: [] };
        let query: any = verifications.where(statusField, '==', statusValue)
          .orderBy(FieldPath.documentId());
        if (cursorId) {
          const cursorSnapshot = await verifications.doc(cursorId).get();
          if (!cursorSnapshot.exists) return { invalidCursor: true, docs: [] };
          query = query.startAfter(cursorSnapshot);
        }
        return query.limit(pageSize + 1).get();
      };

      const [pendingSnapshot, syncPendingSnapshot] = await Promise.all([
        loadStream('status', 'pending', cursorState.pending),
        loadStream('trustSyncStatus', 'pending', cursorState.sync),
      ]);
      if (('invalidCursor' in pendingSnapshot && pendingSnapshot.invalidCursor) || ('invalidCursor' in syncPendingSnapshot && syncPendingSnapshot.invalidCursor)) {
        return res.status(400).json({ error: 'Review queue cursor is no longer valid. Refresh the queue and try again.' });
      }

      const pendingDocs = pendingSnapshot.docs.slice(0, pageSize);
      const syncPendingDocs = syncPendingSnapshot.docs.slice(0, pageSize);
      const nextCursorState = {
        pending: pendingSnapshot.docs.length > pageSize ? pendingDocs[pendingDocs.length - 1]?.id : null,
        sync: syncPendingSnapshot.docs.length > pageSize ? syncPendingDocs[syncPendingDocs.length - 1]?.id : null,
      };
      const hasMore = nextCursorState.pending !== null || nextCursorState.sync !== null;
      const nextCursor = encodeIdentityReviewQueueCursor(nextCursorState);

      const uniqueDocs = new Map<string, any>();
      [...pendingDocs, ...syncPendingDocs].forEach((doc: any) => uniqueDocs.set(doc.id, doc));
      const toQueueItem = (doc: any) => {
        const data = doc.data() || {};
        return {
          verificationId: doc.id,
          subjectUserId: String(data.userId || ''),
          applicantName: typeof data.userDisplayName === 'string' ? data.userDisplayName : 'Applicant',
          documentType: String(data.documentType || 'unknown'),
          maskedDocumentReference: typeof data.documentNumberMasked === 'string' ? data.documentNumberMasked : '',
          evidenceNotes: typeof data.evidenceNotes === 'string' ? data.evidenceNotes : '',
          evidenceAvailable: data.evidenceVerified === true,
          status: String(data.status || 'unknown'),
          rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : null,
          trustSyncStatus: data.trustSyncStatus === 'pending' ? 'pending' : data.trustSyncStatus === 'synced' ? 'synced' : 'unknown',
          submittedAt: data.submittedAt || data.createdAt || null,
        };
      };
      const requests = Array.from(uniqueDocs.values()).map(toQueueItem).filter((item: any) =>
        ['national_id', 'passport', 'drivers_license'].includes(item.documentType.toLowerCase())
      );

      // Legacy terminal records remain a separately bounded manual-audit view.
      // They are deliberately never mixed into automatic retry pagination.
      const [verifiedSnapshot, rejectedSnapshot] = await Promise.all([
        verifications.where('status', '==', 'verified').limit(201).get(),
        verifications.where('status', '==', 'rejected').limit(201).get(),
      ]);
      const legacyDocs = [...verifiedSnapshot.docs, ...rejectedSnapshot.docs]
        .filter((doc: any) => !Object.prototype.hasOwnProperty.call(doc.data() || {}, 'trustSyncStatus'));
      const legacyAudit = legacyDocs.slice(0, 200).map((doc: any) => {
        const item = toQueueItem(doc);
        return { ...item, trustSyncStatus: 'unknown_legacy', requiresManualSyncAudit: true };
      }).filter((item: any) =>
        ['national_id', 'passport', 'drivers_license'].includes(item.documentType.toLowerCase())
      );
      return res.json({
        success: true,
        requests,
        legacyAudit,
        pagination: {
          hasMore,
          nextCursor,
          pageSize,
          legacyScanMayBeIncomplete: legacyDocs.length > 200 ||
            verifiedSnapshot.docs.length > 200 || rejectedSnapshot.docs.length > 200,
        },
      });
    } catch (err: any) {
      console.error('[Identity Review Queue] Failed to load queue:', err);
      return res.status(500).json({ error: 'Failed to load identity review queue.' });
    }
  });

  // 8B. Server-Authoritative Review of Identity Verification
  app.post('/api/verifications/review-identity', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing or malformed authorization token.' });
      }

      const idToken = authHeader.substring(7).trim();
      const verifiedUser = await verifyFirebaseIdToken(idToken);
      if (!verifiedUser) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token.' });
      }

      const { verificationId, subjectUserId, status, rejectionReason, evidenceInspected } = req.body || {};
      if (!verificationId || !subjectUserId || !status) {
        return res.status(400).json({ error: 'Missing required parameters: verificationId, subjectUserId, status.' });
      }

      if (status !== 'verified' && status !== 'rejected') {
        return res.status(400).json({ error: 'Invalid status. Must be "verified" or "rejected".' });
      }

      // 1. Strict anti-self-verification check: User CANNOT review their own verification request
      if (verifiedUser.uid === subjectUserId) {
        return res.status(403).json({ error: 'Forbidden: You cannot review your own verification submission.' });
      }

      // 2. Fail closed: only the server-configured platform owner is authorized.
      // Generic role/verifier claims are not accepted until a server-managed verifier
      // registry and its provisioning/revocation workflow are implemented.
      const isPrivilegedVerifier = verifiedUser.isCeo;

      if (!isPrivilegedVerifier) {
        return res.status(403).json({
          error: 'Forbidden: Only authorized verifiers and platform admins can review verifications.',
        });
      }

      const adminDb = getAdminFirestore();
      const now = new Date().toISOString();
      const normalizedRejectionReason =
        typeof rejectionReason === 'string' ? rejectionReason.trim() : '';

      if (status === 'rejected' && (!normalizedRejectionReason || normalizedRejectionReason.length > 1000)) {
        return res.status(400).json({
          error: 'A rejection reason of 1–1000 characters is required when rejecting a verification.',
        });
      }

      // 3. Validate ownership, document type, and pending state before changing any record.
      // Apply the review outcome and identity flags atomically to prevent partial updates.
      const verifRef = adminDb.collection('verifications').doc(verificationId);
      const subjectPassportRef = adminDb.collection('trustPassports').doc(subjectUserId);
      const subjectUserRef = adminDb.collection('users').doc(subjectUserId);

      // Before a new approval, re-open the actual private object and revalidate its
      // metadata and bytes. Firestore evidence flags alone are not proof that the
      // object still exists or remains intact.
      let validatedEvidence: { path: string; contentType: string; sizeBytes: number } | null = null;
      if (status === 'verified') {
        const preflightSnapshot = await verifRef.get();
        if (!preflightSnapshot.exists) {
          return res.status(404).json({ error: 'Verification request not found.' });
        }
        const preflight = preflightSnapshot.data() || {};
        if (preflight.userId !== subjectUserId) {
          return res.status(403).json({ error: 'Verification request does not belong to the specified subject.' });
        }
        if (preflight.status === 'pending') {
          const expectedPath = identityEvidenceObjectPath(subjectUserId, verificationId);
          if (preflight.evidenceVerified !== true || preflight.evidenceObjectPath !== expectedPath) {
            return res.status(409).json({ error: 'Approval is unavailable until independently validated identity evidence is securely attached.' });
          }
          const evidenceFile = getIdentityEvidenceBucket().file(expectedPath);
          const [exists] = await evidenceFile.exists();
          if (!exists) {
            return res.status(409).json({ error: 'The attached identity evidence is no longer available. Request a new submission.' });
          }
          const [metadata] = await evidenceFile.getMetadata();
          const [bytes] = await evidenceFile.download();
          const contentType = String(metadata.contentType || '').toLowerCase();
          const sizeBytes = Number(metadata.size);
          const validation = validateIdentityEvidenceBytes(bytes, contentType);
          if (
            !validation.valid ||
            !Number.isSafeInteger(sizeBytes) ||
            sizeBytes !== bytes.byteLength ||
            sizeBytes !== preflight.evidenceSizeBytes ||
            contentType !== preflight.evidenceContentType
          ) {
            return res.status(409).json({ error: 'Stored identity evidence failed integrity validation. Approval is blocked.' });
          }
          validatedEvidence = { path: expectedPath, contentType, sizeBytes };
        }
      }

      await adminDb.runTransaction(async (transaction: any) => {
        const verifiedIdentityQuery = adminDb.collection('verifications')
          .where('userId', '==', subjectUserId)
          .where('status', '==', 'verified');
        const [verifSnap, userSnap, verifiedIdentitySnap] = await Promise.all([
          transaction.get(verifRef),
          transaction.get(subjectUserRef),
          transaction.get(verifiedIdentityQuery),
        ]);

        if (!verifSnap.exists) {
          throw new Error('Verification request not found.');
        }
        if (!userSnap.exists) {
          throw new Error('Verification subject account not found.');
        }

        const verification = verifSnap.data() || {};
        const allowedIdentityDocumentTypes = ['national_id', 'passport', 'drivers_license'];
        const documentType = String(verification.documentType || '').toLowerCase();

        if (verification.userId !== subjectUserId) {
          throw new Error('Verification request does not belong to the specified subject.');
        }
        if (!allowedIdentityDocumentTypes.includes(documentType)) {
          throw new Error('This endpoint only reviews identity-document verification requests.');
        }

        // A retry of the exact same committed decision is safe: repair derived flags
        // and continue the Trust Passport sync instead of reporting a false failure.
        if (verification.status !== 'pending') {
          if (!isIdempotentIdentityReview(
            verification,
            status,
            verifiedUser.uid,
            status === 'rejected' ? normalizedRejectionReason : null
          )) {
            throw new IdentityReviewConflictError('This verification request has already been reviewed with a different decision.');
          }
        } else {
          // Approval requires a reviewer inspection attestation on a new decision.
          // Exact same-decision retries remain allowed to repair derived synchronization.
          if (status === 'verified' && verification.status === 'pending' && evidenceInspected !== true) {
            throw new IdentityReviewConflictError('The reviewer must explicitly confirm inspection before approving this identity evidence.');
          }

          // Approval requires the server-validated, immutable evidence object attached
          // by upload-evidence. Client-supplied metadata alone is never sufficient.
          if (status === 'verified') {
            const expectedEvidencePath = identityEvidenceObjectPath(subjectUserId, verificationId);
            const allowedEvidenceTypes = ['image/jpeg', 'image/png', 'application/pdf'];
            if (
              !validatedEvidence ||
              validatedEvidence.path !== expectedEvidencePath ||
              verification.evidenceVerified !== true ||
              verification.evidenceObjectPath !== validatedEvidence.path ||
              verification.evidenceContentType !== validatedEvidence.contentType ||
              verification.evidenceSizeBytes !== validatedEvidence.sizeBytes ||
              !allowedEvidenceTypes.includes(String(verification.evidenceContentType || '')) ||
              !Number.isSafeInteger(verification.evidenceSizeBytes) ||
              verification.evidenceSizeBytes <= 0 ||
              verification.evidenceSizeBytes > 5 * 1024 * 1024
            ) {
              throw new IdentityReviewConflictError(
                'Approval is unavailable until independently validated identity evidence is securely attached.'
              );
            }
          }
          transaction.update(verifRef, {
            status,
            reviewedAt: now,
            verifierUid: verifiedUser.uid,
            verifierId: verifiedUser.uid,
            rejectionReason: status === 'rejected' ? normalizedRejectionReason : null,
            ...(status === 'verified' ? { evidenceInspectedBy: verifiedUser.uid, evidenceInspectedAt: now } : {}),
            trustSyncStatus: 'pending',
            trustSyncUpdatedAt: now,
            evidenceRetentionUntil: verification.evidenceVerified === true
              ? identityEvidenceRetentionDeadline(new Date(now))
              : null,
          });
        }

        // An exact terminal retry also reopens only the derived sync operation.
        if (verification.status !== 'pending') {
          transaction.update(verifRef, { trustSyncStatus: 'pending', trustSyncUpdatedAt: now });
        }

        // Identity is true if this review approves a document OR another approved
        // identity document already exists. Rejecting one submission must not revoke
        // a separate, previously approved identity document.
        const hasVerifiedIdentity = status === 'verified' || verifiedIdentitySnap.docs.some((doc: any) => {
          if (doc.id === verificationId) return false;
          const existingType = String(doc.data()?.documentType || '').toLowerCase();
          return allowedIdentityDocumentTypes.includes(existingType);
        });
        transaction.set(subjectPassportRef, {
          identityVerified: hasVerifiedIdentity,
          updatedAt: now,
        }, { merge: true });
        transaction.update(subjectUserRef, {
          identityVerified: hasVerifiedIdentity,
          updatedAt: now,
        });
      });

      // 6. The review transaction is authoritative. Trust projection sync is a
      // separate derived operation, so a sync outage must not turn a saved review
      // into an apparent failed review. An identical retry safely attempts sync again.
      let syncResult;
      try {
        syncResult = await recomputeAndSyncPublicTrustPassport(subjectUserId, verifiedUser.uid);
      } catch (syncError: any) {
        console.error('[Verification Review] Review saved; Trust Passport sync is pending:', syncError);
        return res.status(202).json({
          success: true,
          status,
          subjectUserId,
          verificationId,
          trustSyncPending: true,
          message: 'Identity review was saved. Trust Passport synchronization is pending; retry the same review to synchronize it.',
        });
      }

      await verifRef.update({ trustSyncStatus: 'synced', trustSyncUpdatedAt: new Date().toISOString() });
      return res.json({
        success: true,
        status,
        subjectUserId,
        verificationId,
        trustScore: syncResult.trustScore,
        trustTier: syncResult.trustTier,
        trustSyncPending: false,
      });
    } catch (err: any) {
      console.error('[Verification Review] Error reviewing verification:', err);
      if (err instanceof IdentityReviewConflictError) {
        return res.status(409).json({ error: err.message });
      }
      return res.status(500).json({ error: err.message || 'Failed to review verification.' });
    }
  });

  // In-memory rate limiting for IL AI endpoints (15 requests per minute per authenticated UID)
  const aiRateLimitMap = new Map<string, { count: number; windowStart: number }>();
  const checkAiRateLimit = (uid: string, limit = 15, windowMs = 60000): boolean => {
    const now = Date.now();
    const record = aiRateLimitMap.get(uid);
    if (!record || now - record.windowStart > windowMs) {
      aiRateLimitMap.set(uid, { count: 1, windowStart: now });
      return true;
    }
    if (record.count >= limit) {
      return false;
    }
    record.count++;
    return true;
  };

  // 9. Advisory AI endpoint (Compatibility route - Secured with ID-Token authentication)
  app.post('/api/ai/advisory', async (req: Request, res: Response) => {
    try {
      // SEC-AI-01: Require cryptographic Firebase ID token verification
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing authorization bearer token.' });
      }
      const idToken = authHeader.substring(7).trim();
      const verifiedUser = await verifyFirebaseIdToken(idToken);
      if (!verifiedUser) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token.' });
      }

      if (!checkAiRateLimit(verifiedUser.uid, 10)) {
        return res.status(429).json({ error: 'Rate limit exceeded for AI Advisory. Please try again in 1 minute.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: 'GEMINI_API_KEY environment variable is missing.' });
      }

      const { type, context } = req.body || {};

      const ai = new GoogleGenAI({ apiKey });

      const prompt = `
You are an expert, supportive AI Career Advisory Engine for GigLink V1.
Your mandate: Provide purely advisory insights, skill gap guidance, readiness assessments, and career recommendations.
You do NOT have authority to hire, grant certifications, make binding decisions, or execute contracts.

ADVISORY REQUEST TYPE: ${type || 'career_recommendation'}
USER CONTEXT:
- Active Persona: ${context?.persona || 'learner'}
- Current Skills: ${Array.isArray(context?.skills) ? context.skills.join(', ') : 'Not specified'}
- Target Role / Goal: ${context?.targetRole || 'Software Development & Design'}
- Trust Score: ${context?.trustScore ?? 'N/A'}
- Opportunity Context: ${context?.opportunityTitle || 'General Career Path'}

Generate a structured JSON response strictly adhering to this JSON format:
{
  "summary": "High-level guidance summary",
  "suggestions": ["Actionable step 1", "Actionable step 2", "Actionable step 3"],
  "recommendedSkillsToAcquire": ["Skill 1", "Skill 2"],
  "readinessScore": 85,
  "explanation": "Detailed contextual breakdown explaining why these recommendations fit the user's Trust Passport and persona progression."
}
Respond with raw valid JSON only, without markdown formatting blocks.
`;

      const primaryModel = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
      const fallbackModel = 'gemini-3.1-flash-lite';

      let responseText = '';
      try {
        const response = await ai.models.generateContent({
          model: primaryModel,
          contents: prompt,
        });
        responseText = response.text || '';
      } catch (primaryErr: any) {
        try {
          const fallbackResponse = await ai.models.generateContent({
            model: fallbackModel,
            contents: prompt,
          });
          responseText = fallbackResponse.text || '';
        } catch (fallbackErr) {
          // Graceful fallback response
          return res.json({
            summary: `Advisory career path for ${context?.persona || 'learner'}.`,
            suggestions: [
              'Complete verified deliverables on open milestones to raise Trust Score.',
              'Submit identity verification documents for Trust Passport badge.',
              'Explore verified opportunities aligned with software and digital contracts.',
            ],
            recommendedSkillsToAcquire: ['Verified Escrow Delivery', 'Client Communication'],
            readinessScore: 80,
            explanation: 'Based on your current persona and profile, completing verified work milestones will systematically unlock higher tier contracts.',
          });
        }
      }

      const cleanJson = responseText.replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsedData = JSON.parse(cleanJson);

      return res.json(parsedData);
    } catch (error: any) {
      console.error('Error generating advisory insight:', error);
      return res.status(500).json({
        error: 'Failed to generate advisory response.',
        details: error?.message || String(error),
      });
    }
  });

  // 10. GigLink Intelligence Layer (IL AI) V1 Authenticated Gateway
  app.post('/api/ai/v1/guidance', async (req: Request, res: Response) => {
    try {
      // 1. Bearer Token Verification
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing or malformed authorization token.' });
      }

      const idToken = authHeader.substring(7).trim();
      const verifiedUser = await verifyFirebaseIdToken(idToken);
      if (!verifiedUser) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token.' });
      }

      // 2. Per-User Rate Limiting (15 requests / min)
      if (!checkAiRateLimit(verifiedUser.uid, 15)) {
        return res.status(429).json({
          error: 'Intelligence Layer request limit reached. Please wait a moment before asking again.',
        });
      }

      const payload = req.body as IlAiGuidanceRequest;
      if (!payload || typeof payload !== 'object') {
        return res.status(400).json({ error: 'Invalid request payload.' });
      }

      // 3. Server-authoritative context building with strict entity authorization
      const sanitizedContext = await buildSanitizedAiContext(verifiedUser.uid, payload);

      // 4. Generate structured guidance via Gemini with safety guardrails
      const guidance = await defaultIlAiService.generateGuidance(
        sanitizedContext,
        payload.message
      );

      return res.json({
        success: true,
        guidance,
      });
    } catch (err: any) {
      console.error('[IL AI V1 Gateway] Error processing guidance request:', err);
      return res.status(500).json({
        error: 'Unable to generate intelligence guidance at this time.',
        details: err?.message || 'Internal error',
      });
    }
  });

  // Vite middleware in development mode
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Static file serving in production mode
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GigLink V1 Express Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
