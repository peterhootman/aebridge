import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newId, uuid5, svgId, lottieId, idPrefix, isValidId, isFigId, isClId, isAeId, isSvgId, isLottieId, toToken, fromToken, SVG_ID_NAMESPACE } from './ids.ts';

test('newId mints cl: and ae: ids with a ulid', () => {
  const cl = newId();
  const ae = newId('ae');
  assert.ok(isClId(cl), cl);
  assert.ok(isAeId(ae), ae);
  assert.equal(cl.length, 3 + 26);
  assert.notEqual(newId(), newId());
});

test('the id grammar accepts the five forms and nothing else', () => {
  assert.ok(isFigId('fig:12:34'));
  assert.ok(isFigId('fig:I12:34;56:78'));
  assert.ok(isFigId('fig:I1:2;3:4;5:6'));
  assert.equal(isFigId('fig:12'), false);
  assert.equal(isFigId('fig:12:34;'), false);
  assert.equal(isFigId('12:34'), false);
  assert.ok(isClId('cl:01ARZ3NDEKTSV4RRFFQ69G5FAV'));
  assert.equal(isClId('cl:01ARZ3NDEKTSV4RRFFQ69G5FAI'), false); // I is not Crockford base32
  assert.equal(isClId('cl:01ARZ3NDEKTSV4RRFFQ69G5FA'), false); // 25 characters
  assert.ok(isAeId('ae:01ARZ3NDEKTSV4RRFFQ69G5FAV'));
  assert.ok(isSvgId('svg:2ed6657d-e927-568b-95e1-2665a8aea6a2'));
  assert.equal(isSvgId('svg:2ed6657d-e927-468b-95e1-2665a8aea6a2'), false); // version 4, not 5
  assert.ok(isLottieId('lt:0:3'));
  assert.equal(isLottieId('lt:0'), false);
  assert.equal(isValidId('frame:1'), false);
  assert.equal(isValidId(''), false);
  assert.equal(idPrefix('fig:1:2'), 'fig');
  assert.equal(idPrefix('lt:2:9'), 'lt');
  assert.equal(idPrefix('nope'), null);
});

test('uuid5 matches RFC 4122 (the DNS namespace vector) and the svg namespace is a fixed uuid', () => {
  // python: uuid.uuid5(uuid.NAMESPACE_DNS, 'www.example.com')
  assert.equal(uuid5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '2ed6657d-e927-568b-95e1-2665a8aea6a2');
  assert.match(SVG_ID_NAMESPACE, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(svgId('/svg/g[1]/rect[2]'), svgId('/svg/g[1]/rect[2]'));
  assert.ok(isSvgId(svgId('/svg/g[1]/rect[2]')));
  assert.notEqual(svgId('/svg/g[1]/rect[2]'), svgId('/svg/g[1]/rect[3]'));
  assert.throws(() => uuid5('x', 'not-a-uuid'));
});

test('lottie ids and identity tokens', () => {
  assert.equal(lottieId(0, 7), 'lt:0:7');
  assert.ok(isLottieId(lottieId(3, 1)));
  assert.equal(toToken('fig:1:2'), 'aeb:fig:1:2');
  assert.equal(fromToken('aeb:fig:1:2'), 'fig:1:2');
  assert.equal(fromToken('aeb:nope'), null);
  assert.equal(fromToken('fig:1:2'), null);
  assert.throws(() => toToken('nope'));
});
