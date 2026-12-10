/** Primitivas compartilhadas do painel — cartão, estados, cabeçalho de tela. */
import type { ComponentChildren, JSX } from "preact";

export function ScreenHeader(props: {
  title: string;
  subtitle?: string;
  action?: ComponentChildren;
}) {
  return (
    <header class="screen-header">
      <div>
        <h1 class="screen-title">{props.title}</h1>
        {props.subtitle && <p class="screen-subtitle">{props.subtitle}</p>}
      </div>
      {props.action}
    </header>
  );
}

export function Card(props: {
  children: ComponentChildren;
  className?: string;
  style?: JSX.CSSProperties;
  muted?: boolean;
  onClick?: () => void;
  asButton?: boolean;
}) {
  const cls = `card${props.className ? ` ${props.className}` : ""}${props.muted ? " card-muted" : ""}`;
  if (props.asButton || props.onClick) {
    return (
      <button type="button" class={cls} style={{ ...props.style, display: "block", width: "100%", textAlign: "left", cursor: "pointer" }} onClick={props.onClick}>
        {props.children}
      </button>
    );
  }
  return <div class={cls} style={props.style}>{props.children}</div>;
}

export function EmptyState(props: {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div class="state-box state-empty">
      <p class="state-title">{props.title}</p>
      {props.body && <p class="state-body">{props.body}</p>}
      {props.actionLabel && props.onAction && (
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={props.onAction}>
          {props.actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState(props: { message: string; onRetry?: () => void }) {
  return (
    <div class="state-box state-error" role="alert">
      <p class="state-title">Não deu para carregar</p>
      <p class="state-body">{props.message}</p>
      {props.onRetry && (
        <button type="button" class="btn-secondary" style={{ marginTop: 16 }} onClick={props.onRetry}>
          Tentar de novo
        </button>
      )}
    </div>
  );
}

export function SkeletonList(props: { rows?: number }) {
  const n = props.rows ?? 3;
  return (
    <div class="skeleton-list" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} class="skeleton-card">
          <div class="skeleton-line" style={{ width: "55%" }} />
          <div class="skeleton-line short" style={{ width: "35%", marginTop: 10 }} />
        </div>
      ))}
    </div>
  );
}

export function Banner(props: { kind: "error" | "ok"; children: ComponentChildren }) {
  return (
    <p class={props.kind === "error" ? "banner-error" : "banner-ok"}>
      {props.children}
    </p>
  );
}

export function RowActions(props: { children: ComponentChildren }) {
  return <div class="row-actions">{props.children}</div>;
}

export function TouchButton(props: {
  variant?: "primary" | "secondary";
  children: ComponentChildren;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
  href?: string;
  style?: JSX.CSSProperties;
}) {
  const cls = props.variant === "primary" ? "btn-primary" : "btn-secondary";
  const style = { height: 48, ...props.style };
  if (props.href) {
    return (
      <a href={props.href} target="_blank" rel="noreferrer" class={cls} style={{ ...style, textDecoration: "none" }}>
        {props.children}
      </a>
    );
  }
  return (
    <button type={props.type ?? "button"} class={cls} style={style} disabled={props.disabled} onClick={props.onClick}>
      {props.children}
    </button>
  );
}
