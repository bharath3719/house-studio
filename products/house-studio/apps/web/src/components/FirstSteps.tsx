import { Icon } from "@keystone/ui";
import { useEditor } from "../editor/context";
import { useSignal } from "../lib/signal";

/**
 * The six steps to a first house (ADR 0014), ticked from the document as it changes. Shown after Draw a house
 * in the Start dialog, until it's closed; each step's button starts its tool.
 */
export function FirstSteps() {
  const editor = useEditor();
  const shown = useSignal(editor.firstStepsShown);
  useSignal(editor.state); // re-read the steps on every change
  if (!shown) return null;
  const steps = editor.firstSteps();
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  return (
    <section className="first-steps" data-testid="first-steps" aria-label="First steps">
      <header className="first-steps__head">
        <strong>{next ? "First steps" : "Your first house is done"}</strong>
        <span className="first-steps__count" data-testid="first-steps-count">
          {done} of {steps.length}
        </span>
        <button
          type="button"
          className="first-steps__close"
          aria-label="Close the first steps"
          data-testid="first-steps-close"
          onClick={() => editor.showFirstSteps(false)}
        >
          <Icon name="close" size={14} />
        </button>
      </header>
      <ol className="first-steps__list">
        {steps.map((step, i) => (
          <li
            key={step.id}
            className={`first-steps__step${step.done ? " is-done" : ""}${step === next ? " is-next" : ""}`}
            data-testid={`first-step-${step.id}`}
            data-done={step.done ? "true" : "false"}
          >
            <button
              type="button"
              className="first-steps__button"
              onClick={() => (step.tool ? editor.setTool(step.tool) : editor.openExport())}
            >
              <span className="first-steps__mark" aria-hidden="true">
                {step.done ? <Icon name="check" size={12} /> : i + 1}
              </span>
              <span className="first-steps__text">
                <span className="first-steps__label">{step.label}</span>
                {step === next ? <span className="first-steps__detail">{step.detail}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {next ? null : (
        <p className="first-steps__done">Samples, every shortcut and more are under Help (?).</p>
      )}
    </section>
  );
}
