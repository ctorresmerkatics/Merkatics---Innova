"use server";

import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { loginSchema } from "@/lib/validation/auth";

export async function loginAction(formData: FormData): Promise<void> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`/login?error=${encodeURIComponent("Correo o contraseña inválidos.")}`);
  }

  try {
    await signIn("credentials", { ...parsed.data, redirectTo: "/organizations" });
  } catch (err) {
    if (err instanceof AuthError) {
      redirect(`/login?error=${encodeURIComponent("Correo o contraseña incorrectos.")}`);
    }
    throw err;
  }
}
