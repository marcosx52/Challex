/**
 * Lo que el MVP recortó: se oculta, no se borra.
 *
 * El loop del MVP es reto en el grupo → prueba en video → el grupo vota →
 * resultado compartible. Estas funciones no sirven a ese loop, así que no se
 * muestran en la navegación ni en Home. Sus pantallas, endpoints y tablas
 * siguen intactos: volver a mostrar una es cambiar su valor a `true`.
 */
export const MVP_SHOW = {
  /** Tienda de cosméticos (`app/tienda.tsx`). */
  shop: false,
  /** Pestaña Ranking: tabla global, semanal y de amigos (`app/(tabs)/ranking.tsx`). */
  globalRanking: false,
  /** Reto semanal global en Home ("Reto del día"). */
  weeklyChallenge: false,
} as const;
