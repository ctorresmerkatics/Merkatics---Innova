import { describe, it, expect } from "vitest";
import { hasRole, assertRole, ForbiddenError } from "../src/lib/auth/permissions";

describe("permisos por rol", () => {
  it("hasRole respeta la jerarquía OWNER > ADMIN > EDITOR > VIEWER", () => {
    expect(hasRole("OWNER", "VIEWER")).toBe(true);
    expect(hasRole("ADMIN", "EDITOR")).toBe(true);
    expect(hasRole("VIEWER", "EDITOR")).toBe(false);
    expect(hasRole("EDITOR", "ADMIN")).toBe(false);
  });

  it("assertRole lanza ForbiddenError cuando el rol es insuficiente", () => {
    expect(() => assertRole("VIEWER", "EDITOR", "crear proyecto")).toThrow(ForbiddenError);
  });

  it("assertRole no lanza cuando el rol alcanza o supera el mínimo", () => {
    expect(() => assertRole("ADMIN", "EDITOR", "crear proyecto")).not.toThrow();
    expect(() => assertRole("OWNER", "OWNER", "cambiar plan")).not.toThrow();
  });
});
