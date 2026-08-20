import { z } from "zod";

// No se permite asignar OWNER al agregar un miembro nuevo; solo un OWNER
// existente puede promover a otro OWNER (ver changeMemberRoleAction).
export const addMemberSchema = z.object({
  email: z.string().trim().email("Correo inválido").max(200),
  role: z.enum(["ADMIN", "EDITOR", "VIEWER"]),
});

export const changeRoleSchema = z.object({
  membershipId: z.string().min(1),
  role: z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER"]),
});

export const removeMemberSchema = z.object({
  membershipId: z.string().min(1),
});
