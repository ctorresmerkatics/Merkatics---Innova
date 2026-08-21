import type { Prisma } from "@prisma/client";
import { aiConfig } from "./config";
import { BudgetExceededError } from "./errors";

/**
 * Presupuesto diario de IA, acotado por organización (no global de verdad):
 * como esta función siempre corre dentro de una transacción con contexto de
 * tenant ya fijado (withOrgContext), RLS mismo ya restringe cualquier
 * agregación a la organización activa. Para "desarrollo" con pocas
 * organizaciones de prueba, un tope por organización es equivalente en la
 * práctica a un tope global, y es más simple de razonar que intentar sumar
 * across organizaciones (que RLS bloquearía de todas formas).
 */
export async function assertDailyBudgetAvailable(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const result = await tx.message.aggregate({
    where: { organizationId, role: "ASSISTANT", createdAt: { gte: startOfDay } },
    _sum: { costUsd: true },
  });

  const spentToday = result._sum.costUsd ?? 0;
  if (spentToday >= aiConfig.AI_DAILY_BUDGET_USD) {
    throw new BudgetExceededError(
      `Se alcanzó el presupuesto diario de IA de esta organización (US$${aiConfig.AI_DAILY_BUDGET_USD.toFixed(2)}). ` +
        "Intenta de nuevo mañana, o ajusta AI_DAILY_BUDGET_USD si esto es solo para desarrollo."
    );
  }
}
