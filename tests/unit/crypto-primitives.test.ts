
import {
  generateSalt,
  bytesToHex,
  sha256Hex,
} from "../../src/modules/field-records/crypto-primitives";

describe("Crypto Primitives", () => {
  describe("generateSalt", () => {
    it("should generate a 32-byte salt by default", () => {
      const salt = generateSalt();

      expect(salt).toBeInstanceOf(Buffer);
      expect(salt.length).toBe(32);
    });

    it("should generate different salts", () => {
      const salt1 = generateSalt();
      const salt2 = generateSalt();

      expect(salt1.equals(salt2)).toBe(false);
    });

    it("should support a custom byte length", () => {
      const salt = generateSalt(16);

      expect(salt.length).toBe(16);
    });

    it("should reject invalid byte lengths", () => {
      expect(() => generateSalt(0)).toThrow();
      expect(() => generateSalt(-1)).toThrow();
      expect(() => generateSalt(1.5)).toThrow();
    });
  });

  describe("bytesToHex", () => {
    it("should convert bytes into lowercase hexadecimal", () => {
      const bytes = Buffer.from([0, 15, 16, 255]);

      expect(bytesToHex(bytes)).toBe("000f10ff");
    });

    it("should return an empty string for empty bytes", () => {
      expect(bytesToHex(new Uint8Array())).toBe("");
    });
  });

  describe("sha256Hex", () => {
    it("should generate the correct SHA-256 hash", () => {
      const input = Buffer.from("abc", "utf8");

      expect(sha256Hex(input)).toBe(
        "ba7816bf8f01cfea414140de5dae2223" +
        "b00361a396177a9cb410ff61f20015ad"
      );
    });

    it("should generate a 64-character hexadecimal hash", () => {
      const hash = sha256Hex(Buffer.from("Agronavis"));

      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });

    it("should produce different hashes for different inputs", () => {
      const hash1 = sha256Hex(Buffer.from("record-1"));
      const hash2 = sha256Hex(Buffer.from("record-2"));

      expect(hash1).not.toBe(hash2);
    });
  });
});
