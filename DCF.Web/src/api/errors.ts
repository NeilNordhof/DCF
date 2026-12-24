/** A non-2xx reply. `serverMessage` is what the server said, fit to show a user; '' when it said nothing. */
export class ApiError extends Error {
  readonly status: number;
  readonly serverMessage: string;

  constructor(status: number, serverMessage: string) {
    super(serverMessage || `Request failed with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.serverMessage = serverMessage;
  }
}

interface ErrorBody {
  error?: unknown;
  errors?: Record<string, string[]>;
}

function parseJson(body: string): ErrorBody | null {
  try {
    return JSON.parse(body) as ErrorBody | null;
  } catch {
    return null;
  }
}

// Error bodies arrive as {"error": "..."}, a plain string, ValidationProblemDetails, ProblemDetails
// with only a generic title, nothing at all, or HTML from the proxy in front of the API.
function readServerMessage(contentType: string, body: string): string {
  if (contentType.startsWith('text/plain')) {
    return body.trim();
  }

  if (!contentType.includes('json')) {
    return '';
  }

  const details = parseJson(body);

  if (typeof details?.error === 'string') {
    return details.error;
  }

  const fieldErrors = Object.entries(details?.errors ?? {});

  // A "$..." key means the request body could not be deserialized. Those messages name .NET types
  // and byte offsets, and the ones listed beside them are side effects of the same failure.
  if (fieldErrors.some(([field]) => field.startsWith('$'))) {
    return '';
  }

  return fieldErrors.flatMap(([, messages]) => messages).join(' ');
}

export async function toApiError(res: Response): Promise<ApiError> {
  const body = await res.text();

  return new ApiError(res.status, readServerMessage(res.headers.get('content-type') ?? '', body));
}

/** The server's own words for a 4xx that has them, otherwise the caller's fallback. */
export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status < 500 && error.serverMessage) {
    return error.serverMessage;
  }

  return fallback;
}
