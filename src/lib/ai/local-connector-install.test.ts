import { describe, expect, it } from 'vitest';
import { localConnectorInstaller } from './local-connector-install';
const id = '0a140278-439a-45db-bf1b-1f8f82a3e8d5';
describe('Windows connector installer', () => {
  it('keeps credentials DPAPI-protected, isolates installations and starts hidden', () => {
    const script = localConnectorInstaller(
      'https://organizap.tpxdigital.com',
      'a'.repeat(64),
      id
    );
    expect(script).toContain('ConvertFrom-SecureString');
    expect(script).toContain('ZeroFreeBSTR');
    expect(script).toContain('Organizap\\Ollama\\' + id);
    expect(script).toContain('$PSScriptRoot');
    expect(script).toContain('-WindowStyle Hidden');
    expect(script).not.toContain('0.0.0.0');
    expect(script).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
  });
  it('rejects insecure origins and shell-injectable parameters', () => {
    expect(() =>
      localConnectorInstaller('http://example.com', 'a'.repeat(64), id)
    ).toThrow();
    expect(() =>
      localConnectorInstaller('https://example.com', "';cmd", id)
    ).toThrow();
    expect(() =>
      localConnectorInstaller('https://example.com', 'a'.repeat(64), "';cmd")
    ).toThrow();
  });
});
