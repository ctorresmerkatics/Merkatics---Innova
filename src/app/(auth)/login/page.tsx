import Link from "next/link";
import { loginAction } from "./actions";

export default function LoginPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  const { error } = searchParams;

  return (
    <main className="card">
      <h1>Iniciar sesión en Merkatics</h1>
      {error && <p className="error">{error}</p>}
      <form action={loginAction}>
        <div className="field">
          <label className="label" htmlFor="email">Correo</label>
          <input className="input" id="email" name="email" type="email" required maxLength={200} />
        </div>
        <div className="field">
          <label className="label" htmlFor="password">Contraseña</label>
          <input className="input" id="password" name="password" type="password" required maxLength={200} />
        </div>
        <button className="btn" type="submit">Entrar</button>
      </form>
      <p style={{ marginTop: "1rem", fontSize: "0.875rem" }}>
        ¿No tienes cuenta? <Link href="/register">Regístrate</Link>
      </p>
    </main>
  );
}
