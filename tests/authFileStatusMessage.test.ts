import { expect, test } from 'bun:test';
import { describeAuthFileStatusMessage } from '../src/features/authFiles/constants';

test('raw upstream JSON shows its message', () => {
  const raw =
    '{"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit."}}';
  expect(describeAuthFileStatusMessage(raw)).toEqual({
    text: "This request would exceed your account's rate limit.",
    code: null,
  });
});

test('a prefix before the JSON is dropped', () => {
  expect(describeAuthFileStatusMessage('429: {"error":{"message":"Slow down"}}').text).toBe(
    'Slow down'
  );
});

test('reason codes come back as codes to translate', () => {
  expect(describeAuthFileStatusMessage('credential_quota')).toEqual({
    text: 'credential_quota',
    code: 'credential_quota',
  });
});

test('plain text is kept, long text is cut', () => {
  expect(describeAuthFileStatusMessage('Token expired').text).toBe('Token expired');
  const long = describeAuthFileStatusMessage('x '.repeat(200)).text;
  expect(long.length).toBe(140);
  expect(long.endsWith('…')).toBe(true);
  expect(describeAuthFileStatusMessage('{not json').text).toBe('{not json');
});
