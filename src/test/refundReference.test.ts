import crypto from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { PaystackAdapter } from '../server/payments/PaystackAdapter';
import { getStableRefundReference } from '../lib/financialLedgerService';

const secret = 'sk_test_refund_reference_suite';

describe('durable Paystack refund references', () => {
  beforeEach(() => {
    process.env.PAYSTACK_SECRET_KEY = secret;
  });

  it('creates a stable, unique reference per attempt within Paystack limits', () => {
    const first = getStableRefundReference('contract_123', 'milestone_456');
    const retry = getStableRefundReference('contract_123', 'milestone_456');
    const secondAttempt = getStableRefundReference('contract_123', 'milestone_456', 2);
    expect(first).toBe(retry);
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(secondAttempt).not.toBe(first);
  });

  it('sends the reserved reference and preserves a pending provider status', async () => {
    const adapter = new PaystackAdapter();
    const reference = 'pstk_ref_contract_milestone';
    adapter.setHttpTransportForTesting(async (request) => {
      expect(request.method).toBe('POST');
      expect(request.path).toBe('/refund');
      expect(request.body.reference).toBe(reference);
      return { status: 200, data: { status: true, data: { id: 101, reference, status: 'pending', transaction_reference: 'original_tx' } } };
    });
    const result = await adapter.executeRefund({ transactionReference: 'original_tx', amount: 250, reference });
    expect(result).toEqual({ refundId: reference, status: 'pending' });
  });

  it('retrieves an existing refund after a duplicate-reference conflict', async () => {
    const adapter = new PaystackAdapter();
    const reference = 'pstk_ref_contract_milestone';
    const requests: string[] = [];
    adapter.setHttpTransportForTesting(async (request) => {
      requests.push(`${request.method} ${request.path}`);
      if (request.method === 'POST') return { status: 409, data: { status: false, message: 'Refund already exists' } };
      return { status: 200, data: { status: true, data: [{ id: 101, reference, status: 'processed', transaction_reference: 'original_tx' }] } };
    });
    const result = await adapter.executeRefund({ transactionReference: 'original_tx', amount: 250, reference });
    expect(requests).toEqual(['POST /refund', `GET /refund?reference=${reference}`]);
    expect(result).toEqual({ refundId: reference, status: 'succeeded' });
  });

  it('maps a provider-confirmed failure without marking it successful', async () => {
    const adapter = new PaystackAdapter();
    adapter.setHttpTransportForTesting(async () => ({
      status: 200,
      data: { status: true, data: { reference: 'pstk_ref_failed', status: 'failed' } },
    }));
    const result = await adapter.executeRefund({ transactionReference: 'original_tx', reference: 'pstk_ref_failed' });
    expect(result.status).toBe('failed');
  });

  it('matches refund webhooks by refund_reference, not the original transaction reference', () => {
    const adapter = new PaystackAdapter();
    const body = JSON.stringify({
      event: 'refund.processed',
      data: { id: 101, refund_reference: 'pstk_ref_contract_milestone', transaction_reference: 'original_tx', status: 'processed', amount: 25000, currency: 'NGN' },
    });
    const signature = crypto.createHmac('sha512', secret).update(body).digest('hex');
    const parsed = adapter.parseWebhookEvent(body, signature, secret);
    expect(parsed.valid).toBe(true);
    expect(parsed.normalizedEvent?.paymentReference).toBe('pstk_ref_contract_milestone');
    expect(parsed.normalizedEvent?.status).toBe('succeeded');

    const pendingBody = JSON.stringify({
      event: 'refund.pending',
      data: { id: 101, refund_reference: 'pstk_ref_contract_milestone', transaction_reference: 'original_tx', status: 'pending' },
    });
    const pendingSignature = crypto.createHmac('sha512', secret).update(pendingBody).digest('hex');
    const pending = adapter.parseWebhookEvent(pendingBody, pendingSignature, secret);
    expect(pending.normalizedEvent?.eventId).not.toBe(parsed.normalizedEvent?.eventId);
  });
});
