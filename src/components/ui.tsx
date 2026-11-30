import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "danger" | "outline" | "ghost";

const VARIANTS: Record<Variant, string> = {
  // Amarillo sobre negro / negro sobre amarillo: contraste > 15:1 (WCAG AAA)
  primary: "bg-yellow-300 text-black border-yellow-300",
  danger: "bg-red-800 text-white border-white",
  outline: "bg-black text-yellow-300 border-yellow-300",
  ghost: "bg-black text-white border-white",
};

interface BigButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  children: ReactNode;
  hint?: string;
}

/** Botón táctil gigante (≥ 88 px de alto) pensado para usarse sin mirar la pantalla. */
export function BigButton({ variant = "outline", children, hint, className = "", ...props }: BigButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={`flex min-h-[88px] w-full flex-col items-center justify-center rounded-2xl border-4 px-4 py-3 text-center text-2xl font-extrabold uppercase tracking-wide transition-transform active:scale-[0.98] disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
    >
      <span>{children}</span>
      {hint ? <span className="mt-1 text-base font-semibold normal-case tracking-normal">{hint}</span> : null}
    </button>
  );
}

export const linkButtonClass = (variant: Variant = "outline") =>
  `flex min-h-[88px] w-full flex-col items-center justify-center rounded-2xl border-4 px-4 py-3 text-center text-2xl font-extrabold uppercase tracking-wide ${VARIANTS[variant]}`;

export const inputClass =
  "min-h-[56px] w-full rounded-xl border-2 border-white bg-black px-4 py-3 text-xl text-white placeholder:text-zinc-400";

export const smallButtonClass =
  "min-h-[56px] rounded-xl border-2 border-yellow-300 bg-black px-5 py-2 text-lg font-bold text-yellow-300 disabled:opacity-50";

export function Card({ title, children, id }: { title?: string; children: ReactNode; id?: string }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border-2 border-zinc-500 bg-black p-4">
      {title ? (
        <h2 id={id} className="mb-3 text-2xl font-extrabold text-yellow-300">
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}
