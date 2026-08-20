import Link from "next/link";
import { registerAction } from "./actions";

export default function RegisterPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  const { error } = searchParams;

  return (
    <main className="card">
      <h1>Crear cuenta en Merkatics</h1>
      {error && <p className="error">{error}</p>}
      <form action={registerAction}>
        <div className="field">
          <label className="label" htmlFor="name">Nombre</label>
          <input className="input" id="name" name="name" type="text" required maxLength={120} />
        </div>
        <div className="field">
          <label className="label" htmlFor="email">Correo</label>
          <input className="input" id="email" name="email" type="email" required maxLength={200} />
        </div>
        <div className="field">
          <label className="label" htmlFor="password">Contraseña</label>
          <input className="input" id="password" name="password" type="password" required minLength={8} maxLength={200} />
        </div>
        <button className="btn" type="submit">Crear cuenta</button>
      </form>
      <p style={{ marginTop: "1rem", fontSize: "0.875rem" }}>
        ¿Ya tienes cuenta? <Link href="/login">Inicia sesión</Link>
      </p>
    </main>
  );
}
