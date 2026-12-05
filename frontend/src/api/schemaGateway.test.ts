import { SchemaGatewayClient, SchemaGatewayError } from './schemaGateway';

/**
 * Unit tests for the BFF schema gateway client (M11, TDS v2.0 §4.5). The
 * fetch API is mocked on globalThis; the tested unit is DOM-free.
 */

const schemaGatewayBase = '';

// Arrange: shared successful schema payload.
const productsSchema = {
  type: 'object',
  title: 'Products',
  properties: {
    name: { type: 'string' },
  },
};

function mockFetch(status: number, body: unknown, headers: Record<string, string> = {}): {
  calls: Array<{ url: string; init: RequestInit | undefined }>;
} {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  (globalThis as Record<string, unknown>).fetch = (url: unknown, init?: unknown) => {
    calls.push({ url: String(url), init: init as RequestInit });
    return Promise.resolve(
      new Response(JSON.stringify(body), { status, headers }),
    );
  };
  return { calls };
}

describe('SchemaGatewayClient.getModuleSchema', () => {
  it('returns the parsed schema for a 200 response and sends the bearer token', async () => {
    // Arrange
    const { calls } = mockFetch(200, productsSchema, { 'Content-Type': 'application/json' });
    const client = new SchemaGatewayClient(schemaGatewayBase, () => 'test-token');

    // Act
    const schema = await client.getModuleSchema('products');

    // Assert
    expect(schema).toEqual(productsSchema);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/schemas/products.json');
    expect(new Headers(calls[0].init?.headers).get('Authorization')).toBe('Bearer test-token');
  });

  it('omits the Authorization header when the token provider yields an empty string', async () => {
    // Arrange
    const { calls } = mockFetch(200, productsSchema);
    const client = new SchemaGatewayClient(schemaGatewayBase, () => '');

    // Act
    await client.getModuleSchema('products');

    // Assert
    expect(new Headers(calls[0].init?.headers).get('Authorization')).toBeNull();
  });

  it('URL-encodes the module id', async () => {
    // Arrange
    const { calls } = mockFetch(200, productsSchema);
    const client = new SchemaGatewayClient(schemaGatewayBase, () => 'test-token');

    // Act
    await client.getModuleSchema('orders/sub');

    // Assert
    expect(calls[0].url).toBe('/schemas/orders%2Fsub.json');
  });

  it('throws SchemaGatewayError with the status for a 401 response', async () => {
    // Arrange
    mockFetch(401, { message: 'unauthenticated' });
    const client = new SchemaGatewayClient(schemaGatewayBase, () => 'expired-token');

    // Act + Assert
    await expect(client.getModuleSchema('products')).rejects.toBeInstanceOf(SchemaGatewayError);
    await expect(client.getModuleSchema('products')).rejects.toMatchObject({
      status: 401,
      message: expect.stringContaining('401'),
    });
  });
});
