/** Parse browser API responses without leaking proxy HTML or parser internals into the UI. */
export class ApiResponseError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = status;
    this.retryable = status === 408 || status === 425 || status === 429 || status >= 500;
  }
}

type ClientResponse = Pick<Response, 'ok' | 'status' | 'text'>;

export async function readApiJson<T>(
  response: ClientResponse,
  fallback: string,
): Promise<T> {
  let body: string;
  try {
    body = await response.text();
  } catch {
    throw new ApiResponseError(`${fallback} Tente novamente.`, response.status);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new ApiResponseError(
      response.status === 404
        ? `${fallback} O endpoint não está disponível neste ambiente.`
        : `${fallback} O serviço retornou uma resposta inválida. Tente novamente.`,
      response.status,
    );
  }

  if (!response.ok) {
    const detail = payload && typeof payload === 'object' && 'error' in payload
      ? (payload as { error?: unknown }).error
      : undefined;
    const message = typeof detail === 'string' && detail.trim() ? detail : `${fallback} (HTTP ${response.status}).`;
    throw new ApiResponseError(message, response.status);
  }

  return payload as T;
}
