import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { presenceEnd, usePresence } from './presence';
import { CloseButton } from './CloseButton';
import { trapTab } from './trapTab';
import { reviewDesign, type Finding, type Severity } from '../learn/review';
import type { Topology } from '../sim/types';
import './Review.css';

/* ==========================================================================
   Design review.

   A dialog, not a rail: it is read once, between edits, and then the reader
   goes and changes something. It reads the wiring (see learn/review.ts) and
   says so up front, because a clean review is not a proof and a reader who
   takes it for one will skip "Can you break it?".
   ========================================================================== */

export interface ReviewProps {
  open: boolean;
  onClose: () => void;
  topology: Topology;
  /** Select these parts on the canvas, so the inspector and the view follow. */
  onShow: (ids: readonly string[]) => void;
  /** Open the recipe that shows how to wire a fix. */
  onRecipe?: (id: string) => void;
}

const SEVERITY_WORD: Record<Severity, string> = {
  high: 'Fix first',
  medium: 'Worth fixing',
  info: 'Good to know',
};

const GROUPS: readonly Severity[] = ['high', 'medium', 'info'];

export function Review({ open, onClose, topology, onShow, onRecipe }: ReviewProps) {
  const { mounted, closing, unmount } = usePresence(open);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Read while it is on screen, not on every snapshot: the topology only
  // changes when the reader edits, and the list should not shuffle while they
  // read it. Keyed on `mounted`, not `open`, so the exit animation keeps the
  // findings it is fading out instead of flashing "nothing found".
  const findings = useMemo(
    () => (mounted ? reviewDesign(topology) : []),
    [mounted, topology],
  );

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

  const count = (s: Severity) => findings.filter((f) => f.severity === s).length;
  const empty = topology.nodes.length === 0;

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
        aria-labelledby="rv-title"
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
          <h2 id="rv-title" className="rv-title">
            Design review
          </h2>
          <CloseButton onClick={onClose} />
        </div>

        <div className="rv-body">
          <p className="rv-lede">
            Reads how the parts are wired, in the terms of the AWS Well-Architected
            reliability and performance pillars. It does not run anything: use{' '}
            <strong>Can you break it?</strong> for what the design does under failure.
          </p>

          {empty ? (
            <p className="rv-empty">Add something to the canvas first.</p>
          ) : findings.length === 0 ? (
            <p className="rv-clean" role="status">
              Nothing found in the wiring. That is not a proof: nothing here looks at
              load, cost or security.
            </p>
          ) : (
            <>
              <p className="rv-summary" role="status">
                {findings.length} thing{findings.length === 1 ? '' : 's'} to look at
                {GROUPS.filter((s) => count(s) > 0).map((s, i) => (
                  <span key={s}>
                    {i === 0 ? ': ' : ', '}
                    {count(s)} {SEVERITY_WORD[s].toLowerCase()}
                  </span>
                ))}
                .
              </p>
              {GROUPS.map((sev) => {
                const items = findings.filter((f) => f.severity === sev);
                if (items.length === 0) return null;
                return (
                  <section
                    key={sev}
                    className="rv-group"
                    aria-label={SEVERITY_WORD[sev]}
                  >
                    <h3 className={`rv-group-title rv-${sev}`}>{SEVERITY_WORD[sev]}</h3>
                    <ul className="rv-list">
                      {items.map((f) => (
                        <FindingRow
                          key={f.id}
                          finding={f}
                          onShow={() => {
                            onShow(f.nodeIds);
                            onClose();
                          }}
                          onRecipe={
                            onRecipe && f.recipe
                              ? () => {
                                  onClose();
                                  onRecipe(f.recipe!);
                                }
                              : undefined
                          }
                        />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </>
          )}

          <p className="rv-foot">
            Not checked: security, cost, and whether the parts are big enough for the
            load. Regional managed services (the balancer, CDN, queues, S3, DynamoDB,
            Lambda, API Gateway) are not reported as single points of failure, because
            they spread across zones themselves.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FindingRow({
  finding: f,
  onShow,
  onRecipe,
}: {
  finding: Finding;
  onShow: () => void;
  onRecipe?: () => void;
}) {
  return (
    <li className="rv-item">
      <div className="rv-item-head">
        <span className={`rv-chip rv-${f.severity}`}>{SEVERITY_WORD[f.severity]}</span>
        <span className="rv-pillar">{f.pillar}</span>
      </div>
      <p className="rv-item-title">{f.title}</p>
      <p className="rv-item-detail">{f.detail}</p>
      <p className="rv-item-fix">
        <span className="rv-item-fix-label">Try:</span> {f.fix}
      </p>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onShow}>
        Show on the canvas
      </button>
      {onRecipe && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRecipe}>
          How to wire it
        </button>
      )}
    </li>
  );
}
