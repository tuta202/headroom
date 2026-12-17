import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { presenceEnd, usePresence } from './presence';
import { CloseButton } from './CloseButton';
import { trapTab } from './trapTab';
import { RECIPES, type Applied, type Recipe } from '../learn/recipes';
import type { Topology } from '../sim/types';
import './Review.css';
import './Recipes.css';

/* ==========================================================================
   Recipes: how to wire the common patterns, and a way to have it done.

   For someone who does not yet know that an autoscaler is joined to what it
   resizes by a line that carries no requests, or that a cache goes between a
   server and its database. Each recipe says what to place, which lines to
   draw and which setting to look at, and "Build it for me" makes the same
   change on the design on the canvas (see learn/recipes.ts).
   ========================================================================== */

export interface RecipesProps {
  open: boolean;
  onClose: () => void;
  topology: Topology;
  selectedIds: readonly string[];
  /** The recipe to open at, when something sent the reader to one. */
  focusId?: string | null;
  /** Make the change. The app commits it as one undoable step. */
  onApply: (applied: Applied) => void;
  /** Select these parts on the canvas. */
  onShow: (ids: readonly string[]) => void;
}

type Outcome = { id: string; ok: boolean; text: string; added: readonly string[] };

export function Recipes({
  open,
  onClose,
  topology,
  selectedIds,
  focusId,
  onApply,
  onShow,
}: RecipesProps) {
  const { mounted, closing, unmount } = usePresence(open);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // Opens on the recipe it was sent to, or on none: a list to choose from.
  useEffect(() => {
    if (open) {
      setExpanded(focusId ?? null);
      setOutcome(null);
    }
  }, [open, focusId]);

  useEffect(() => {
    if (!open) return;
    const opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const card = cardRef.current;
    card?.focus();
    return () => {
      const active = document.activeElement;
      if (!active || active === document.body || card?.contains(active)) {
        opener?.focus();
      }
    };
  }, [open]);

  if (!mounted) return null;

  const build = (r: Recipe) => {
    const res = r.apply(topology, selectedIds);
    if (!res.ok) {
      setOutcome({
        id: r.id,
        ok: false,
        text:
          topology.nodes.length === 0
            ? `${res.reason} The canvas is empty: open Examples in the menu for a design to start from.`
            : res.reason,
        added: [],
      });
      return;
    }
    onApply(res);
    setOutcome({ id: r.id, ok: true, text: res.message, added: res.added });
  };

  return createPortal(
    <div
      className={`rv-root${closing ? ' is-closing' : ''}`}
      inert={closing || undefined}
    >
      <div className="rv-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={cardRef}
        className="rv-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rc-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          trapTab(e, cardRef.current);
        }}
        onTransitionEnd={presenceEnd(closing, unmount)}
      >
        <div className="rv-head">
          <h2 id="rc-title" className="rv-title">
            Recipes
          </h2>
          <CloseButton onClick={onClose} />
        </div>
        <div className="rv-body">
          <p className="rv-lede">
            How to wire the common patterns, step by step. Each one can also be built on
            your design: it adds to what is there, keeps your settings, and is one undo.
            Select a part first if you want it to use that one.
          </p>
          <ul className="rv-list rc-list">
            {RECIPES.map((r) => {
              const isOpen = expanded === r.id;
              const mine = outcome?.id === r.id ? outcome : null;
              return (
                <li key={r.id} className="rv-item rc-item">
                  <h3 className="rc-name">
                    <button
                      type="button"
                      className="rc-toggle"
                      aria-expanded={isOpen}
                      aria-controls={`rc-${r.id}`}
                      onClick={() => setExpanded(isOpen ? null : r.id)}
                    >
                      <span className="rv-item-title">{r.title}</span>
                      <span className="rv-item-detail">{r.goal}</span>
                    </button>
                  </h3>
                  {isOpen && (
                    <div id={`rc-${r.id}`} className="rc-body">
                      <p className="rv-item-detail">
                        <strong>Use it when:</strong> {r.useWhen}
                      </p>
                      <p className="rv-item-detail">
                        <strong>By hand:</strong>
                      </p>
                      <ol className="rc-steps">
                        {r.steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                      <p className="rv-item-detail">
                        <strong>Watch for:</strong> {r.watch}
                      </p>
                      <p className="rv-item-detail">
                        <strong>It does not fix:</strong> {r.limits}
                      </p>
                      {r.example && (
                        <p className="rv-item-detail">
                          Finished, it looks like the example “{r.example}”.
                        </p>
                      )}
                      <p className="rv-item-detail rc-needs">Needs: {r.needs}</p>
                      <div className="rc-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => build(r)}
                        >
                          Build it for me
                        </button>
                        {mine?.ok && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              onShow(mine.added);
                              onClose();
                            }}
                          >
                            Show on the canvas
                          </button>
                        )}
                      </div>
                      {mine && (
                        <p className={mine.ok ? 'rc-done' : 'rc-refused'} role="status">
                          {mine.ok ? 'Done. ' : 'Not done: '}
                          {mine.text}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="rv-foot">
            The text of each recipe is checked against the simulator: every one is built
            on a design and played, and has to do what it says. It is a starting point,
            so size the parts for your own load and watch the numbers.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
