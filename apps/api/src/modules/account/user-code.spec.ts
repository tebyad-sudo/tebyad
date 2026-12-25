import { parseUserCode, userCode } from './user-code.js';

describe('unique user code', () => {
  const id = '3f2b8c1e-9d4a-4b7e-8f21-0a1b2c3d4e5f';
  it('is the random tail of the account id, grouped by four', () => {
    expect(userCode(id)).toBe('TB-0A1B-2C3D-4E5F');
  });
  it('parses with or without dashes, any case, and rejects anything else', () => {
    expect(parseUserCode('TB-0A1B-2C3D-4E5F')).toBe('0a1b2c3d4e5f');
    expect(parseUserCode(' tb0a1b2c3d4e5f ')).toBe('0a1b2c3d4e5f');
    expect(parseUserCode('0A1B-2C3D-4E5F')).toBeNull();
    expect(parseUserCode("TB-0A1B-2C3D-4E5'")).toBeNull();
    expect(parseUserCode('TB-0A1B-2C3D-4E5G')).toBeNull();
  });
  it('round-trips', () => {
    expect(id.replace(/-/g, '').endsWith(parseUserCode(userCode(id))!)).toBe(true);
  });
});
