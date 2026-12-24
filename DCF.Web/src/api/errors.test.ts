import { describe, expect, it } from 'vitest';
import { errorReplies, toResponse } from '../test/fakeApi';
import { AuthExpiredError } from './client';
import { ApiError, getErrorMessage, toApiError } from './errors';

describe('toApiError', () => {
  it.each([
    ['an {"error"} object', errorReplies.showDateInPast, 'Show date cannot be in the past.'],
    ['a plain string', errorReplies.tooFewPlayers, 'At least 4 players must join before the draft can open'],
    ['model validation', errorReplies.missingCorpsName, 'The Name field is required.'],
    ['a body the server could not deserialize', errorReplies.unreadableShowDate, ''],
    ['a bare 404', errorReplies.notFound, ''],
    ['a bare 500', errorReplies.serverError, ''],
    ['an empty 403', errorReplies.forbidden, ''],
    ['an nginx 413 page', errorReplies.proxyTooLarge, ''],
    ['an nginx 502 page', errorReplies.proxyBadGateway, ''],
    ['a cut-off JSON body', { status: 400, contentType: 'application/json', body: '{"error":"Show da' }, ''],
  ])('reads %s', async (_case, reply, expected) => {
    const error = await toApiError(toResponse(reply));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(reply.status);
    expect(error.serverMessage).toBe(expected);
  });

  it('joins the messages when several fields fail validation', async () => {
    const body = '{"title":"One or more validation errors occurred.","status":400,"errors":{"CorpsIds":["The CorpsIds field is required."],"Schedule":["The Schedule field is required."]}}';

    const error = await toApiError(toResponse({ status: 400, contentType: 'application/problem+json', body }));

    expect(error.serverMessage).toBe('The CorpsIds field is required. The Schedule field is required.');
  });

  it('names the status in the log message when the server said nothing', async () => {
    const error = await toApiError(toResponse(errorReplies.serverError));

    expect(error.message).toBe('Request failed with status 500');
  });
});

describe('getErrorMessage', () => {
  it('returns the server message for a 4xx', () => {
    const error = new ApiError(409, 'This league is full.');

    expect(getErrorMessage(error, 'Failed to join league.')).toBe('This league is full.');
  });

  it.each([
    ['a 4xx with nothing to say', new ApiError(404, '')],
    ['a 5xx, whatever it says', new ApiError(500, 'Object reference not set to an instance of an object.')],
    ['a network failure', new TypeError('Failed to fetch')],
    ['an expired session', new AuthExpiredError('Session expired')],
    ['something that is not an Error', 'boom'],
  ])('returns the fallback for %s', (_case, error) => {
    expect(getErrorMessage(error, 'Failed to save.')).toBe('Failed to save.');
  });
});
