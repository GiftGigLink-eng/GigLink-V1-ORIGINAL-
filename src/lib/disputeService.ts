/**
 * GigLink Contract Dispute Resolution & Mutual Cancellation Service (Phase 6)
 *
 * Implements:
 * 1. Dispute initiation on active contracts/milestones with evidence tracking
 * 2. Mutual Cancellation negotiation (two-way agreement)
 * 3. Admin arbitration validation with financial execution disabled until provider-backed settlement exists
 * 4. Resilient persistence across local authoritative store and Firestore
 * 5. Provider-confirmed financial settlement is required before any financial resolution
 */

import {
  ContractDisputeRecord,
  DisputeEvidence,
  DisputeReasonCategory,
  MutualCancellationProposal,
  AdminArbitrationVerdict,
  GigLinkContract,
  FinancialLedgerRecord,
} from '../types';
import { getContract, persistContract, normalizeContractData } from './contractService';
import { calculatePlatformFee } from './financialService';

// Mutex queue per contract ID to serialize concurrent local and transaction operations
const disputeMutexes = new Map<string, Promise<any>>();

async function runWithDisputeLock<T>(contractId: string, op: () => Promise<T>): Promise<T> {
  const currentLock = disputeMutexes.get(contractId) || Promise.resolve();
  let releaseLock: () => void;
  const newLock = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  disputeMutexes.set(contractId, currentLock.then(() => newLock));

  try {
    await currentLock;
    return await op();
  } finally {
    releaseLock!();
    if (disputeMutexes.get(contractId) === newLock) {
      disputeMutexes.delete(contractId);
    }
  }
}

export function calculatePlatformFeeSplit(grossAmount: number, customFeeRate = 0.05) {
  const fee = calculatePlatformFee(grossAmount, customFeeRate);
  return {
    grossAmount,
    platformFeeRate: fee.platformFeeRate,
    platformFeeAmount: fee.platformFeeAmount,
    netTalentAmount: fee.netTalentAmount,
  };
}

/**
 * Authority check: Can a user raise a dispute on this contract?
 */
export function canRaiseDispute(
  contract: GigLinkContract,
  userId: string,
  milestoneId?: string | null
): { allowed: boolean; reason?: string } {
  if (!contract) {
    return { allowed: false, reason: 'Contract does not exist.' };
  }

  // 1. Participant boundary
  const isCreator = userId === contract.creatorId;
  const isTalent = userId === contract.talentId;
  if (!isCreator && !isTalent) {
    return { allowed: false, reason: 'Unauthorized: Only contract participants can raise a dispute.' };
  }

  // 2. Contract status boundary: must be active
  if (contract.status !== 'active') {
    return {
      allowed: false,
      reason: `Cannot raise dispute on a contract with status '${contract.status}'. Contract must be active.`,
    };
  }

  // 3. Check if an active dispute is already open
  if (contract.disputeStatus === 'open' || contract.disputeStatus === 'under_admin_review') {
    return { allowed: false, reason: 'An active dispute is already open on this contract.' };
  }

  // 4. If milestone is targeted, verify existence and paymentState
  if (milestoneId) {
    const milestone = contract.milestones.find((m) => m.id === milestoneId);
    if (!milestone) {
      return { allowed: false, reason: `Target milestone '${milestoneId}' not found.` };
    }
    if (milestone.paymentState === 'released') {
      return { allowed: false, reason: 'Cannot dispute a milestone whose funds have already been released.' };
    }
    if (milestone.paymentState === 'refunded') {
      return { allowed: false, reason: 'Cannot dispute a milestone whose funds have already been refunded.' };
    }
  }

  return { allowed: true };
}

/**
 * Raise a formal contract dispute
 */
export async function raiseContractDispute(params: {
  contractId: string;
  userId: string;
  reasonCategory: DisputeReasonCategory;
  description: string;
  requestedRemedy: 'full_refund' | 'partial_refund' | 'full_release' | 'scope_adjustment';
  disputedMilestoneId?: string | null;
  evidence?: DisputeEvidence[];
}): Promise<{ contract: GigLinkContract; dispute: ContractDisputeRecord }> {
  const {
    contractId,
    userId,
    reasonCategory,
    description,
    requestedRemedy,
    disputedMilestoneId,
    evidence = [],
  } = params;

  return runWithDisputeLock(contractId, async () => {
    const local = await getContract(contractId);
    if (!local) throw new Error(`Contract ${contractId} not found.`);
    const currentContract = normalizeContractData(local);

    const check = canRaiseDispute(currentContract, userId, disputedMilestoneId);
    if (!check.allowed) {
      throw new Error(check.reason);
    }

    const now = new Date().toISOString();
    const role: 'creator' | 'talent' = userId === currentContract.creatorId ? 'creator' : 'talent';

    const disputeRecord: ContractDisputeRecord = {
      id: `dispute_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      contractId,
      disputedByUserId: userId,
      disputedByRole: role,
      disputedMilestoneId: disputedMilestoneId || null,
      reasonCategory,
      description,
      requestedRemedy,
      status: 'open',
      evidence: evidence || [],
      cancellationProposals: [],
      createdAt: now,
      updatedAt: now,
    };

    // Update milestones if target milestone was specified
    const updatedMilestones = currentContract.milestones.map((m) => {
      if (disputedMilestoneId && m.id === disputedMilestoneId) {
        return {
          ...m,
          disputeStatus: 'disputed' as const,
          disputeReason: description,
          disputedAt: now,
          updatedAt: now,
        };
      }
      return m;
    });

    const updatedContract: GigLinkContract = {
      ...currentContract,
      disputeStatus: 'open',
      disputes: [...(currentContract.disputes || []), disputeRecord],
      milestones: updatedMilestones,
      updatedAt: now,
    };

    await persistContract(updatedContract);

    return { contract: updatedContract, dispute: disputeRecord };
  });
}

/**
 * Authority check: Can a user propose mutual cancellation?
 */
export function canProposeMutualCancellation(
  contract: GigLinkContract,
  userId: string,
  refundToClientAmount: number,
  releaseToTalentAmount: number
): { allowed: boolean; reason?: string } {
  if (!contract) {
    return { allowed: false, reason: 'Contract does not exist.' };
  }

  // 1. Participant boundary
  const isCreator = userId === contract.creatorId;
  const isTalent = userId === contract.talentId;
  if (!isCreator && !isTalent) {
    return { allowed: false, reason: 'Unauthorized: Only contract participants can propose mutual cancellation.' };
  }

  // 2. Contract lifecycle boundary
  if (contract.status !== 'active' && contract.status !== 'disputed') {
    return {
      allowed: false,
      reason: `Cannot propose cancellation on a ${contract.status} contract. Contract must be active or in dispute.`,
    };
  }

  // 3. Check for pending cancellation proposals
  const existingPending = (contract.cancellationProposals || []).find((p) => p.status === 'pending');
  if (existingPending) {
    return { allowed: false, reason: 'A mutual cancellation proposal is already pending review.' };
  }

  // 4. Held Escrow Math Validation
  const heldEscrow = contract.milestones
    .filter((m) => m.paymentState === 'held')
    .reduce((sum, m) => sum + (m.fundedAmount || m.amount), 0);

  if (refundToClientAmount < 0 || releaseToTalentAmount < 0) {
    return { allowed: false, reason: 'Settlement amounts cannot be negative.' };
  }

  const proposedSum = Math.round((refundToClientAmount + releaseToTalentAmount) * 100) / 100;
  const expectedHeld = Math.round(heldEscrow * 100) / 100;

  if (Math.abs(proposedSum - expectedHeld) > 0.001) {
    return {
      allowed: false,
      reason: `Invalid settlement split: Proposed sum ($${proposedSum}) must exactly match total held escrow ($${expectedHeld}).`,
    };
  }

  return { allowed: true };
}

/**
 * Propose a mutual cancellation agreement
 */
export async function proposeMutualCancellation(params: {
  contractId: string;
  userId: string;
  reason: string;
  refundToClientAmount: number;
  releaseToTalentAmount: number;
  currency?: string;
  disputeId?: string | null;
}): Promise<{ contract: GigLinkContract; proposal: MutualCancellationProposal }> {
  const {
    contractId,
    userId,
    reason,
    refundToClientAmount,
    releaseToTalentAmount,
    currency = 'USD',
    disputeId,
  } = params;

  return runWithDisputeLock(contractId, async () => {
    const local = await getContract(contractId);
    if (!local) throw new Error(`Contract ${contractId} not found.`);
    const currentContract = normalizeContractData(local);

    const check = canProposeMutualCancellation(
      currentContract,
      userId,
      refundToClientAmount,
      releaseToTalentAmount
    );
    if (!check.allowed) {
      throw new Error(check.reason);
    }

    const now = new Date().toISOString();
    const role: 'creator' | 'talent' = userId === currentContract.creatorId ? 'creator' : 'talent';

    const proposal: MutualCancellationProposal = {
      id: `canc_prop_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      contractId,
      disputeId: disputeId || null,
      proposedByUserId: userId,
      proposedByRole: role,
      proposedAt: now,
      reason,
      refundToClientAmount,
      releaseToTalentAmount,
      currency,
      status: 'pending',
    };

    const updatedContract: GigLinkContract = {
      ...currentContract,
      cancellationProposals: [...(currentContract.cancellationProposals || []), proposal],
      updatedAt: now,
    };

    await persistContract(updatedContract);

    return { contract: updatedContract, proposal };
  });
}

/**
 * Authority check: Can a user respond to a mutual cancellation proposal?
 */
export function canRespondToCancellationProposal(
  contract: GigLinkContract,
  proposalId: string,
  userId: string,
  decision: 'accept' | 'reject'
): { allowed: boolean; reason?: string } {
  if (!contract) return { allowed: false, reason: 'Contract does not exist.' };

  const proposal = (contract.cancellationProposals || []).find((p) => p.id === proposalId);
  if (!proposal) {
    return { allowed: false, reason: 'Cancellation proposal not found.' };
  }

  if (proposal.status !== 'pending') {
    return { allowed: false, reason: `Proposal is already ${proposal.status}.` };
  }

  // Self-approval is strictly forbidden
  if (proposal.proposedByUserId === userId) {
    return { allowed: false, reason: 'Unauthorized: You cannot accept or reject your own cancellation proposal.' };
  }

  // Must be counterparty
  const isParticipant = userId === contract.creatorId || userId === contract.talentId;
  if (!isParticipant) {
    return { allowed: false, reason: 'Unauthorized: Only the counterparty can respond to this proposal.' };
  }

  // A mutual decision may be recorded only after the server has a provider-backed
  // settlement workflow. The legacy client-side settlement path is intentionally disabled.
  if (decision === 'accept') {
    return {
      allowed: false,
      reason: 'Cancellation acceptance is temporarily unavailable until provider-confirmed settlement is enabled. No funds have been moved.',
    };
  }

  return { allowed: true };
}

/**
 * Respond to a mutual cancellation proposal (Accept or Reject)
 * Acceptance is fail-closed until provider-confirmed settlement is implemented.
 */
export async function respondToCancellationProposal(params: {
  contractId: string;
  proposalId: string;
  userId: string;
  decision: 'accept' | 'reject';
  responseNote?: string;
}): Promise<{
  contract: GigLinkContract;
  proposal: MutualCancellationProposal;
  ledgerRecords?: FinancialLedgerRecord[];
}> {
  const { contractId, proposalId, userId, decision, responseNote } = params;

  return runWithDisputeLock(contractId, async () => {
    const local = await getContract(contractId);
    if (!local) throw new Error(`Contract ${contractId} not found.`);
    const currentContract = normalizeContractData(local);

    const check = canRespondToCancellationProposal(currentContract, proposalId, userId, decision);
    if (!check.allowed) {
      throw new Error(check.reason);
    }

    const now = new Date().toISOString();
    const existingProposal = currentContract.cancellationProposals!.find((p) => p.id === proposalId)!;

    if (decision === 'reject') {
      const updatedProposals = currentContract.cancellationProposals!.map((p) => {
        if (p.id === proposalId) {
          return {
            ...p,
            status: 'rejected' as const,
            respondedAt: now,
            respondedByUserId: userId,
            responseNote: responseNote || null,
          };
        }
        return p;
      });

      const updatedContract: GigLinkContract = {
        ...currentContract,
        cancellationProposals: updatedProposals,
        updatedAt: now,
      };

      await persistContract(updatedContract);
      return { contract: updatedContract, proposal: { ...existingProposal, status: 'rejected' } };
    }

    // Defensive fail-closed guard: do not create successful-looking ledger records
    // or transition milestone payment states without provider-confirmed settlement.
    throw new Error(
      'Cancellation acceptance is unavailable until provider-confirmed settlement is enabled. No funds have been moved.'
    );
  });
}

/**
 * Authority check: Can an admin render an arbitration verdict?
 */
export function canAdminArbitrateDispute(
  contract: GigLinkContract,
  adminId: string,
  userIsAdmin: boolean,
  clientRefundAmount: number,
  talentReleaseGrossAmount: number
): { allowed: boolean; reason?: string } {
  if (!contract) return { allowed: false, reason: 'Contract does not exist.' };

  // 1. Strict Administrator Authorization Check
  if (!userIsAdmin || !adminId.trim()) {
    return { allowed: false, reason: 'Unauthorized: Only verified Platform Administrators can execute arbitration verdicts.' };
  }

  // 2. Dispute requirement
  if (contract.disputeStatus !== 'open' && contract.disputeStatus !== 'under_admin_review') {
    return { allowed: false, reason: 'Contract is not currently in an active or escalatable dispute status.' };
  }

  // 3. Held Escrow Math Validation
  const heldEscrow = contract.milestones
    .filter((m) => m.paymentState === 'held')
    .reduce((sum, m) => sum + (m.fundedAmount || m.amount), 0);

  if (clientRefundAmount < 0 || talentReleaseGrossAmount < 0) {
    return { allowed: false, reason: 'Settlement amounts cannot be negative.' };
  }

  const proposedSum = Math.round((clientRefundAmount + talentReleaseGrossAmount) * 100) / 100;
  const expectedHeld = Math.round(heldEscrow * 100) / 100;

  if (Math.abs(proposedSum - expectedHeld) > 0.001) {
    return {
      allowed: false,
      reason: `Arbitration split mismatch: Sum of refund ($${proposedSum}) must match total held escrow ($${expectedHeld}) exactly.`,
    };
  }

  // A verdict must not be represented as a financial resolution until each
  // provider refund/payout has been reserved and independently confirmed.
  return {
    allowed: false,
    reason: 'Admin arbitration settlement is unavailable until provider-confirmed refund and payout orchestration is enabled. No funds have been moved.',
  };
}

/**
 * Server-Authoritative Platform Admin Arbitration Verdict
 * Financial execution is fail-closed until provider-backed settlement is implemented.
 */
export async function executeAdminArbitration(params: {
  contractId: string;
  adminId: string;
  userIsAdmin: boolean;
  verdictType: 'full_refund_client' | 'full_release_talent' | 'split_settlement';
  clientRefundAmount: number;
  talentReleaseGrossAmount: number;
  adminNotes: string;
  currency?: string;
}): Promise<{
  contract: GigLinkContract;
  verdict: AdminArbitrationVerdict;
  ledgerRecords: FinancialLedgerRecord[];
}> {
  const {
    contractId,
    adminId,
    userIsAdmin,
    clientRefundAmount,
    talentReleaseGrossAmount,
  } = params;

  return runWithDisputeLock(contractId, async () => {
    const local = await getContract(contractId);
    if (!local) throw new Error(`Contract ${contractId} not found.`);
    const currentContract = normalizeContractData(local);

    const check = canAdminArbitrateDispute(
      currentContract,
      adminId,
      userIsAdmin,
      clientRefundAmount,
      talentReleaseGrossAmount
    );
    if (!check.allowed) {
      throw new Error(check.reason);
    }

    // Defensive fail-closed guard. This must remain even if the validation
    // helper is changed: no ledger or contract mutation without provider proof.
    throw new Error(
      'Admin arbitration settlement is unavailable until provider-confirmed refund and payout orchestration is enabled. No funds have been moved.'
    );
  });
}

/**
 * Authority check: Can a user submit supporting evidence/documents to an active dispute?
 */
export function canAddDisputeEvidence(
  contract: GigLinkContract,
  disputeId: string,
  userId: string,
  userIsOrgAdmin = false
): { allowed: boolean; reason?: string } {
  if (!contract) {
    return { allowed: false, reason: 'Contract does not exist.' };
  }

  const isCreator = userId === contract.creatorId || userIsOrgAdmin;
  const isTalent = userId === contract.talentId;

  if (!isCreator && !isTalent) {
    return { allowed: false, reason: 'Unauthorized: Only contract participants can add dispute evidence.' };
  }

  if (contract.status === 'completed' || contract.status === 'cancelled') {
    return { allowed: false, reason: `Cannot submit evidence to a sealed contract with status '${contract.status}'.` };
  }

  const dispute = (contract.disputes || []).find((d) => d.id === disputeId);
  if (!dispute) {
    return { allowed: false, reason: 'Dispute record not found on contract.' };
  }

  if (dispute.status !== 'open' && dispute.status !== 'under_admin_review') {
    return { allowed: false, reason: `Cannot add evidence: Dispute is already in '${dispute.status}' status.` };
  }

  return { allowed: true };
}

/**
 * Adds an evidence attachment to an active dispute.
 */
export async function addDisputeEvidence(params: {
  contractId: string;
  disputeId: string;
  userId: string;
  evidence: Omit<DisputeEvidence, 'id' | 'uploadedAt' | 'uploadedByUserId' | 'uploadedByRole'>;
  userIsOrgAdmin?: boolean;
}): Promise<{ contract: GigLinkContract; evidence: DisputeEvidence }> {
  const { contractId, disputeId, userId, evidence, userIsOrgAdmin = false } = params;

  return runWithDisputeLock(contractId, async () => {
    const local = await getContract(contractId);
    if (!local) throw new Error(`Contract ${contractId} not found.`);
    const currentContract = normalizeContractData(local);

    const check = canAddDisputeEvidence(currentContract, disputeId, userId, userIsOrgAdmin);
    if (!check.allowed) {
      throw new Error(check.reason);
    }

    const now = new Date().toISOString();
    const role: 'creator' | 'talent' | 'admin' =
      userIsOrgAdmin ? 'admin' : userId === currentContract.creatorId ? 'creator' : 'talent';

    const newEvidence: DisputeEvidence = {
      id: `ev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      uploadedByUserId: userId,
      uploadedByRole: role,
      title: evidence.title.trim(),
      fileUrl: evidence.fileUrl.trim(),
      fileType: evidence.fileType || 'document',
      fileSize: evidence.fileSize,
      uploadedAt: now,
      description: evidence.description?.trim(),
    };

    const updatedDisputes = (currentContract.disputes || []).map((d) => {
      if (d.id === disputeId) {
        return {
          ...d,
          evidence: [...(d.evidence || []), newEvidence],
          updatedAt: now,
        };
      }
      return d;
    });

    const updatedContract: GigLinkContract = {
      ...currentContract,
      disputes: updatedDisputes,
      updatedAt: now,
    };

    await persistContract(updatedContract);
    return { contract: updatedContract, evidence: newEvidence };
  });
}

