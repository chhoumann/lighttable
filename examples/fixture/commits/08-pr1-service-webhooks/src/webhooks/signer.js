import crypto from 'node:crypto';

export function signWebhookPayload(payloadString, timestamp, signingKey) {
  const material = `${timestamp}.${payloadString}`;
  const digest = crypto.createHmac('sha256', signingKey).update(material).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

export function verifyWebhookSignature(payloadString, headerValue, signingKey) {
  if (typeof headerValue !== 'string') return false;
  const parts = Object.fromEntries(
    headerValue.split(',').map((segment) => {
      const idx = segment.indexOf('=');
      return idx === -1 ? [segment, ''] : [segment.slice(0, idx), segment.slice(idx + 1)];
    })
  );
  if (!parts.t || !parts.v1) return false;
  const expected = signWebhookPayload(payloadString, parts.t, signingKey);
  const actualBuf = Buffer.from(headerValue, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}
