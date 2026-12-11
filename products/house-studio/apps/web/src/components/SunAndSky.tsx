import { Button, CommitInput, Field, Icon, Panel, Segmented, Select } from "@keystone/ui";
import { furnitureItem } from "../domain/furnitureCatalog";
import {
  EXPOSURE_LIMITS,
  formatClock,
  formatCoordinate,
  LAMP_LIMITS,
  northFromTurn,
  northTurn,
  parseClock,
  parseCoordinate,
  PLACES,
  type SunState,
} from "../domain/lighting";
import type { FurnitureEntity, InteriorLights, SkyKind } from "../domain/schema";
import { useEditor } from "../editor/context";
import type { Editor } from "../editor/Editor";
import { useSignal } from "../lib/signal";
import { formatAngle, parseAngle } from "../units";

/** The sun, the sky and the lamps (ADR 0009): the bar over the 3D view, the panels and the plan's north. */

const SKY_OPTIONS = [
  { value: "clear", label: "Clear", title: "A clear blue sky and hard shadows" },
  { value: "hazy", label: "Hazy", title: "A pale sky and softer sun" },
  { value: "overcast", label: "Overcast", title: "Cloud cover: no sun, soft even light" },
] as const satisfies readonly { value: SkyKind; label: string; title: string }[];

const INTERIOR_OPTIONS = [
  { value: "auto", label: "Auto", title: "Lamps come on when the sun is low or down" },
  { value: "on", label: "On", title: "Lamps on, whatever the time" },
  { value: "off", label: "Off", title: "Lamps off" },
] as const satisfies readonly { value: InteriorLights; label: string; title: string }[];

const LIGHT_MODES = [
  { value: "studio", label: "Studio", title: "Even light for modelling" },
  { value: "sun", label: "Sun", title: "The site's sun and sky at the chosen moment, and the lamps" },
] as const;

const PLACE_OPTIONS = PLACES.map((p) => ({ value: p.name, label: p.name, group: p.region }));

const ON_OPTIONS = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
] as const;

const KELVIN_PRESETS = [
  { value: "2700", label: "Warm", title: "2700 K, like an incandescent bulb" },
  { value: "3000", label: "Soft", title: "3000 K, warm white" },
  { value: "4000", label: "Neutral", title: "4000 K, neutral white" },
  { value: "5000", label: "Cool", title: "5000 K, cool daylight white" },
] as const;

/** When the sun rises and sets, or that it doesn't, for the bar and the panel. */
function sunTimesText(sun: SunState): string {
  if (sun.polar === true) return "Sun up all day";
  if (sun.polar === false) return "Sun down all day";
  return `Sunrise ${sun.sunrise === null ? "–" : formatClock(sun.sunrise)} · Sunset ${
    sun.sunset === null ? "–" : formatClock(sun.sunset)
  }`;
}

function DateInput({ editor, testId, id }: { editor: Editor; testId: string; id?: string }) {
  return (
    <span className="ui-input">
      <input
        id={id}
        type="date"
        data-testid={testId}
        aria-label={id ? undefined : "Date"}
        value={editor.lighting.date}
        required
        onChange={(e) => {
          if (e.currentTarget.value)
            editor.updateLighting({ date: e.currentTarget.value }, "Change the date");
        }}
      />
    </span>
  );
}

/** Degrees, 0 to 359, for the sky's turn. */
const turnDegrees = (radians: number) => Math.round((((radians * 180) / Math.PI) % 360) + 360) % 360;

/** The HDRI sky's turn as a slider: the picture and its sun go round together. */
function SkyTurn({ editor, testId, id }: { editor: Editor; testId: string; id?: string }) {
  const hdri = editor.lighting.hdri;
  if (!hdri) return null;
  return (
    <span className="sky-turn">
      <input
        id={id}
        type="range"
        data-testid={testId}
        aria-label={id ? undefined : "Turn the sky"}
        min={0}
        max={359}
        step={1}
        value={turnDegrees(hdri.turn)}
        onChange={(e) => editor.turnSky((Number(e.currentTarget.value) * Math.PI) / 180, "sky-turn")}
      />
      <output>{turnDegrees(hdri.turn)}°</output>
    </span>
  );
}

/**
 * Over the 3D view while the sun lights it: the day and the time, which drag through the day; with an HDRI
 * sky that has its own sun, the sky's name and its turn instead.
 */
export function SunBar() {
  const editor = useEditor();
  useSignal(editor.state);
  const lighting = editor.lighting;
  const sun = editor.sunState();
  const shown = editor.shownSky();
  if (shown?.sky?.light.sun)
    return (
      <div className="sun-bar" data-testid="sun-bar" aria-label="Sun">
        <Icon name="image" size={16} />
        <span className="sun-bar__place" title="The sky picture: change it in the Sun and sky panel">
          {shown.picture.name}
        </span>
        <SkyTurn editor={editor} testId="sun-bar-sky-turn" />
        <span className="sun-bar__facts">The picture's sun lights the house</span>
      </div>
    );
  return (
    <div className="sun-bar" data-testid="sun-bar" aria-label="Sun">
      <Icon name="sun" size={16} />
      <span className="sun-bar__place" title="The site: change it in the Sun and sky panel">
        {editor.site.place || "Site"}
      </span>
      <DateInput editor={editor} testId="sun-date" />
      <input
        type="range"
        className="sun-bar__time"
        data-testid="sun-time"
        aria-label="Time of day"
        min={0}
        max={1435}
        step={5}
        value={lighting.time}
        onChange={(e) =>
          editor.updateLighting({ time: Number(e.currentTarget.value) }, "Change the time of day", "sun-time")
        }
      />
      <span className="sun-bar__clock" data-testid="sun-clock">
        {formatClock(lighting.time)}
      </span>
      <span className="sun-bar__facts">{sunTimesText(sun)}</span>
    </div>
  );
}

/**
 * The plan's north arrow: it points to true north, which the site's north setting turns. The plan never
 * rotates, so up the screen is always up the plan.
 */
export function NorthArrow() {
  const editor = useEditor();
  useSignal(editor.state);
  const turn = (northTurn(editor.site.north) * 180) / Math.PI;
  return (
    <div className="north-arrow" data-testid="north-arrow" title="North" aria-label="North">
      <svg
        width="34"
        height="34"
        viewBox="-17 -17 34 34"
        aria-hidden
        style={{ transform: `rotate(${turn}deg)` }}
      >
        <circle r="15" className="north-arrow__ring" />
        <path d="M-2.6 -7.5 V-12.5 L2.6 -7.5 V-12.5" className="north-arrow__letter" />
        <path d="M0 -5 L5 11 L0 8 L-5 11 Z" className="north-arrow__needle" />
      </svg>
    </div>
  );
}

/** The project's site, moment and sky, in the project inspector. */
export function SunPanel() {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const site = editor.site;
  const lighting = editor.lighting;
  const sun = editor.sunState();
  const shown = editor.shownSky();
  const pictureSun = !!shown?.sky?.light.sun;
  const degrees = (radians: number) => `${((radians * 180) / Math.PI).toFixed(1)}°`;
  const importing = useSignal(editor.importing);
  return (
    <Panel title="Sun and sky">
      <Field label="3D light">
        {() => (
          <Segmented
            label="3D light"
            testId="light-mode"
            value={state.sunlight ? "sun" : "studio"}
            options={LIGHT_MODES}
            onChange={(mode) => editor.toggleSunlight(mode === "sun")}
          />
        )}
      </Field>
      <Field label="Sky picture">
        {() =>
          shown ? (
            <span className="sky-picture" data-testid="sky-picture">
              <Icon name="image" size={14} />
              <span className="sky-picture__name" data-testid="sky-picture-name" title={shown.picture.name}>
                {shown.picture.name}
              </span>
              <Button
                icon="close"
                variant="ghost"
                aria-label="Remove the sky picture"
                data-testid="sky-remove"
                title="Go back to the modelled sky"
                onClick={() => editor.removeSky()}
              />
            </span>
          ) : (
            <Button
              icon="import"
              data-testid="sky-import"
              disabled={importing}
              title="Use an HDRI panorama (.hdr or .exr) as the sky and its light"
              onClick={() => void editor.importSkyFromFile()}
            >
              Import HDRI
            </Button>
          )
        }
      </Field>
      {shown ? (
        <Field label="Turn sky">{(id) => <SkyTurn editor={editor} testId="sky-turn" id={id} />}</Field>
      ) : null}
      <Field label="Place">
        {(id) => (
          <Select
            id={id}
            testId="site-place"
            value={PLACES.some((p) => p.name === site.place) ? site.place : ""}
            placeholder={site.place || "Custom"}
            options={PLACE_OPTIONS}
            onChange={(name) => editor.setSitePlace(name)}
          />
        )}
      </Field>
      {(["lat", "lon"] as const).map((axis) => (
        <Field key={axis} label={axis === "lat" ? "Latitude" : "Longitude"}>
          {(id) => (
            <CommitInput
              id={id}
              testId={axis === "lat" ? "site-latitude" : "site-longitude"}
              value={formatCoordinate(axis === "lat" ? site.latitude : site.longitude, axis)}
              onCommit={(text) => {
                const value = parseCoordinate(text, axis);
                if (value === null) return false;
                const patch = axis === "lat" ? { latitude: value } : { longitude: value };
                return editor.updateSite({ ...patch, place: "" }, "Move the site");
              }}
            />
          )}
        </Field>
      ))}
      <Field label="Time zone">
        {(id) => (
          <CommitInput
            id={id}
            testId="site-timezone"
            value={site.timeZone}
            onCommit={(text) => editor.updateSite({ timeZone: text.trim() }, "Change the time zone")}
          />
        )}
      </Field>
      <Field label="North">
        {(id) => (
          <CommitInput
            id={id}
            testId="site-north"
            value={formatAngle(northTurn(site.north))}
            onCommit={(text) => {
              const turn = parseAngle(text);
              return turn !== null && editor.updateSite({ north: northFromTurn(turn) }, "Turn north");
            }}
          />
        )}
      </Field>
      <Field label="Date">{(id) => <DateInput editor={editor} testId="lighting-date" id={id} />}</Field>
      <Field label="Time">
        {(id) => (
          <CommitInput
            id={id}
            testId="lighting-time"
            value={formatClock(lighting.time)}
            onCommit={(text) => {
              const time = parseClock(text);
              return time !== null && editor.updateLighting({ time }, "Change the time of day");
            }}
          />
        )}
      </Field>
      {shown ? null : (
        <Field label="Sky">
          {() => (
            <Segmented
              label="Sky"
              testId="lighting-sky"
              value={lighting.sky}
              options={SKY_OPTIONS}
              onChange={(sky) => editor.updateLighting({ sky }, "Change the sky")}
            />
          )}
        </Field>
      )}
      <Field label="Exposure">
        {(id) => (
          <span className="exposure">
            <input
              id={id}
              type="range"
              data-testid="lighting-exposure"
              min={EXPOSURE_LIMITS[0]}
              max={EXPOSURE_LIMITS[1]}
              step={0.25}
              value={lighting.exposure}
              onChange={(e) =>
                editor.updateLighting(
                  { exposure: Number(e.currentTarget.value) },
                  "Change the exposure",
                  "lighting-exposure",
                )
              }
            />
            <output htmlFor={id}>
              {lighting.exposure > 0 ? "+" : ""}
              {lighting.exposure} EV
            </output>
          </span>
        )}
      </Field>
      <Field label="Lamps">
        {() => (
          <Segmented
            label="Lamps"
            testId="lighting-interior"
            value={lighting.interior}
            options={INTERIOR_OPTIONS}
            onChange={(interior) => editor.updateLighting({ interior }, "Change the lamps")}
          />
        )}
      </Field>
      <dl className="facts">
        <dt>Sun</dt>
        <dd data-testid="sun-position">
          {degrees(sun.altitude)} up ·{" "}
          {degrees(((sun.azimuth % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))} from north
        </dd>
        <dt>Day</dt>
        <dd data-testid="sun-times">{pictureSun ? "From the sky picture" : sunTimesText(sun)}</dd>
      </dl>
      <p className="inspector__hint">
        {shown
          ? shown.status === "missing" || shown.status === "failed"
            ? "The sky picture couldn't be read, so the modelled sky shows. Import it again."
            : pictureSun
              ? "The picture's sun lights the house: turn the sky to move it. Its light is scaled to a real sky's; nudge the exposure here."
              : "The picture has no sun bright enough to cast shadows, so the light is overcast at the chosen time."
          : "Exposure adjusts itself to the light, like a camera; nudge it here. Lamps in light fittings shine in the sun view; on Auto they come on as the sun goes down."}
      </p>
    </Panel>
  );
}

/** A light fitting's lamp: on or off, how bright, how warm. */
export function LightPanel({ pieces }: { pieces: readonly FurnitureEntity[] }) {
  const editor = useEditor();
  const state = useSignal(editor.state);
  const fittings = pieces.filter((f) => furnitureItem(f.item).light);
  if (!fittings.length) return null;
  const ids = fittings.map((f) => f.id);
  const shown = fittings.map((f) => {
    const spec = furnitureItem(f.item).light!;
    return {
      on: f.light?.on ?? true,
      lumens: f.light?.lumens ?? spec.lumens,
      kelvin: f.light?.kelvin ?? spec.kelvin,
    };
  });
  const same = <T,>(values: T[]): T | null => (values.every((v) => v === values[0]) ? values[0]! : null);
  const on = same(shown.map((s) => s.on));
  const lumens = same(shown.map((s) => s.lumens));
  const kelvin = same(shown.map((s) => s.kelvin));
  const number = (text: string, unit: RegExp) => {
    const match = new RegExp(`^\\s*(\\d*\\.?\\d+)\\s*(?:${unit.source})?\\s*$`, "i").exec(text);
    return match ? parseFloat(match[1]!) : null;
  };
  return (
    <Panel title="Light">
      <Field label="Lamp">
        {() => (
          <Segmented
            label="Lamp"
            testId="light-on"
            value={on === null ? ("" as "on") : on ? "on" : "off"}
            options={ON_OPTIONS}
            onChange={(next) =>
              editor.setFurnitureLight(ids, { on: next === "on" }, next === "on" ? "Switch on" : "Switch off")
            }
          />
        )}
      </Field>
      <Field label="Brightness">
        {(id) => (
          <CommitInput
            id={id}
            testId="light-lumens"
            value={lumens === null ? "" : `${lumens} lm`}
            onCommit={(text) => {
              const value = number(text, /lm|lumens?/);
              return value !== null && editor.setFurnitureLight(ids, { lumens: value }, "Change brightness");
            }}
          />
        )}
      </Field>
      <Field label="Colour">
        {() => (
          <Segmented
            label="Colour"
            testId="light-colour"
            value={(kelvin === null ? "" : String(kelvin)) as "2700"}
            options={KELVIN_PRESETS}
            onChange={(next) =>
              editor.setFurnitureLight(ids, { kelvin: Number(next) }, "Change light colour")
            }
          />
        )}
      </Field>
      <Field label="Temperature">
        {(id) => (
          <CommitInput
            id={id}
            testId="light-kelvin"
            value={kelvin === null ? "" : `${kelvin} K`}
            onCommit={(text) => {
              const value = number(text, /k|kelvin/);
              return (
                value !== null && editor.setFurnitureLight(ids, { kelvin: value }, "Change light colour")
              );
            }}
          />
        )}
      </Field>
      <p className="inspector__hint">
        {`From ${LAMP_LIMITS.lumens[0]} to ${LAMP_LIMITS.lumens[1]} lm and ${LAMP_LIMITS.kelvin[0]} to ${LAMP_LIMITS.kelvin[1]} K. `}
        {state.sunlight
          ? "Lamps shine in the sun view when the panel's Lamps setting says so."
          : "Lamps shine in the sun view: turn on Sun and sky in the top bar."}
      </p>
    </Panel>
  );
}
