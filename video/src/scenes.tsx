import React from "react";
import { Icon } from "./icons";
import {
  At,
  Box,
  Curve,
  GreyLines,
  Label,
  Line,
  Mover,
  Node,
  Progress,
  SceneFrame,
  TaskCard,
  useSec,
} from "./kit";
import { BRIGHT, GREEN, LINE, RED, TEXT } from "./theme";
import { interpolate } from "remotion";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

// ---------------------------------------------------------------- scene 1

const Scene1: React.FC = () => {
  const s = useSec();
  const fill = interpolate(s, [4.5, 11], [0, 1], clamp);
  return (
    <>
      <Node x={300} y={520} kind="person" label="you" t={1} />
      <Line a={[356, 520]} b={[704, 520]} t={2.4} />
      <Node x={760} y={520} kind="chat" label="agent" t={2.4} />
      <Box x={1260} y={520} w={300} h={110} t={4} size={24}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, alignItems: "center" }}>
          <div>add dark mode</div>
        </div>
      </Box>
      <Line a={[816, 520]} b={[1110, 520]} t={3.6} />
      <Progress x={1260} y={550} w={240} t={4.5} value={fill} />
      <Node x={300} y={290} kind="eye" label="watching" t={6.5} />
      <Line a={[356, 290]} b={[1200, 466]} t={6.8} dur={1.4} dashed />
      <Node x={500} y={720} kind="clock" label="waiting" t={8.5} />
    </>
  );
};

// ---------------------------------------------------------------- scene 2

/** The red picture of scene 2. `o` shifts all times (use -100 to show it finished). */
const Clash: React.FC<{ o: number }> = ({ o }) => {
  const s = useSec();
  const red = s >= o + 7.5;
  const c = red ? RED : LINE;
  const ys = [330, 520, 710];
  return (
    <>
      <Node x={260} y={520} kind="person" label="you" t={o + 0.8} />
      {ys.map((y, i) => (
        <React.Fragment key={y}>
          <Node x={700} y={y} kind="chat" label="agent" t={o + 1.6 + i * 0.5} r={46} />
          <Line a={[654, y]} b={[316, 520]} t={o + 1.8 + i * 0.5} />
          <Line a={[746, y]} b={[1300, 520]} t={o + 5} dur={1.6} color={c} />
        </React.Fragment>
      ))}
      <Node x={1400} y={520} kind="file" label="app.ts" t={o + 3.4} color={c} />
      <Label x={1400} y={640} t={o + 8} color={RED}>
        same file, changed twice
      </Label>
      <Box x={260} y={750} w={240} h={64} t={o + 10.5} color={RED} textColor={RED}>
        you sort it out
      </Box>
    </>
  );
};

const Scene2: React.FC = () => <Clash o={0} />;

// ---------------------------------------------------------------- scene 3

const Scene3: React.FC = () => {
  const s = useSec();
  const gone = interpolate(s, [0, 1.4], [1, 0], clamp);
  const xs = [140, 380, 380, 760, 760, 1140, 1140, 1520, 1520];
  const ts = [7, 8, 8.8, 9.6, 10.4, 11.2, 12, 12.8, 13.8];
  const names = ["plan", "build", "check", "merge"];
  return (
    <>
      {gone > 0 ? (
        <div style={{ position: "absolute", inset: 0, opacity: gone }}>
          <Clash o={-100} />
        </div>
      ) : null}
      <Line a={[100, 540]} b={[1820, 540]} t={1} dur={2.2} />
      {names.map((n, i) => (
        <Box key={n} x={380 + i * 380} y={540} w={240} h={110} t={3.5 + i} size={30}>
          {n}
        </Box>
      ))}
      <Mover times={ts} xs={xs} ys={ts.map(() => 540)}>
        <div style={{ width: 28, height: 28, background: BRIGHT, borderRadius: 4 }} />
      </Mover>
      <Node x={1140} y={760} kind="gate" label="fixed check" t={9} r={50} />
      <Node x={1500} y={290} kind="person" t={11} dim={0.5} r={50} />
      <Line a={[1450, 320]} b={[1180, 715]} t={11.6} dashed dim={0.6} />
      <Label x={1500} y={390} t={11.2} dim={0.7}>
        only when it matters
      </Label>
    </>
  );
};

// ---------------------------------------------------------------- scene 4

const Scene4: React.FC = () => {
  const workers = [
    { y: 250, tag: "general", dim: 1 },
    { y: 420, tag: "tester", dim: 1 },
    { y: 590, tag: "docs", dim: 1 },
    { y: 760, tag: "security", dim: 0.35 },
  ];
  return (
    <>
      <Node x={200} y={500} kind="person" label="you" t={1} />
      <Line a={[256, 500]} b={[464, 500]} t={1.8} />
      <Node x={520} y={500} kind="crown" label="lead" t={2.4} />
      <Line a={[576, 500]} b={[784, 500]} t={3.6} />
      <Node x={840} y={500} kind="board" label="board" t={4.2} />
      {workers.map((w, i) => (
        <React.Fragment key={w.tag}>
          {w.dim === 1 ? (
            <Line a={[896, 500]} b={[1144, w.y]} t={6 + i * 0.7} dur={0.8} />
          ) : null}
          <Node
            x={1200}
            y={w.y}
            kind="wrench"
            label={w.tag}
            t={6.2 + i * 0.7}
            dim={w.dim}
            r={46}
          />
        </React.Fragment>
      ))}
      <Node x={1580} y={420} kind="checker" label="checker" t={10.5} />
      <Line a={[1246, 420]} b={[1520, 420]} t={11} dur={0.8} />
      <Node x={640} y={230} kind="binoculars" label="scouts" t={13.5} r={46} />
      <Node x={1000} y={230} kind="binoculars" t={14.2} r={46} />
      <Line a={[666, 268]} b={[820, 444]} t={14.6} dashed />
      <Line a={[974, 268]} b={[860, 444]} t={15} dashed />
    </>
  );
};

// ---------------------------------------------------------------- scene 5

const XS5 = [260, 540, 820, 1100, 1380, 1660];

const Scene5: React.FC = () => {
  const s = useSec();
  const stages: { text: string; icon: "board" | "folder" | "file" | "checker" | "tests" | "merge" }[] = [
    { text: "board", icon: "board" },
    { text: "worker, own copy", icon: "folder" },
    { text: "prep: files check", icon: "file" },
    { text: "checker", icon: "checker" },
    { text: "tests", icon: "tests" },
    { text: "merge", icon: "merge" },
  ];
  const checkerRed = s >= 9 && s < 14.5;
  const checkerGreen = s >= 14.5;
  const colors = [
    LINE,
    LINE,
    LINE,
    checkerRed ? RED : checkerGreen ? GREEN : LINE,
    s >= 15.6 ? GREEN : LINE,
    s >= 17.2 ? GREEN : LINE,
  ];
  const ts = [5, 6, 7, 8.2, 11.8, 12.8, 13.4, 14.4, 15.4, 16.8];
  const cx = [260, 540, 820, 1100, 1100, 540, 820, 1100, 1380, 1660];
  return (
    <>
      {stages.map((st, i) => (
        <React.Fragment key={st.text}>
          <Box x={XS5[i]} y={520} w={220} h={90} t={1 + i * 0.6} color={colors[i]} size={22}>
            {st.text}
          </Box>
          <At t={1 + i * 0.6}>
            <div style={{ position: "absolute", left: XS5[i] - 16, top: 590 }}>
              <Icon kind={st.icon} size={32} color={colors[i]} />
            </div>
          </At>
          {i > 0 ? (
            <Line a={[XS5[i - 1] + 110, 520]} b={[XS5[i] - 110, 520]} t={1.3 + i * 0.6} dur={0.5} arrow />
          ) : null}
        </React.Fragment>
      ))}
      <Mover times={ts} xs={cx} ys={ts.map(() => 440)}>
        <TaskCard />
      </Mover>
      {s >= 9 && s < 14 ? (
        <Label x={1100} y={680} t={9} color={RED} w={640}>
          sent back: empty input breaks it
        </Label>
      ) : null}
      <Curve d="M1100 475 C1100 300 540 300 540 475" head={[540, 475, 90]} t={10.4} color={LINE} />
      <Label x={820} y={340} t={11.6}>
        try 2
      </Label>
      <Label x={1100} y={680} t={14.6} color={GREEN}>
        {checkerGreen ? "checker OK" : ""}
      </Label>
      <At t={15.6}>
        <div style={{ position: "absolute", left: 1380 - 16, top: 380 }}>
          <Icon kind="tick" size={32} color={GREEN} />
        </div>
      </At>
      <Label x={1660} y={680} t={17.2} color={GREEN}>
        merged
      </Label>
    </>
  );
};

// ---------------------------------------------------------------- scene 6

const Scene6: React.FC = () => {
  const s = useSec();
  const answered = s >= 9;
  const bar = s < 4.5 ? interpolate(s, [3, 4.5], [0.1, 0.3], clamp) : s < 9.5 ? 0.3 : interpolate(s, [9.5, 14.5], [0.3, 0.95], clamp);
  const pipe = ["board", "worker, own copy", "prep: files check", "checker", "tests", "merge"];
  const qc = answered ? GREEN : RED;
  return (
    <>
      {pipe.map((p, i) => (
        <React.Fragment key={p}>
          <Box x={XS5[i]} y={290} w={220} h={70} t={0.6} dim={0.3} size={20}>
            {p}
          </Box>
          {i > 0 ? <Line a={[XS5[i - 1] + 110, 290]} b={[XS5[i] - 110, 290]} t={0.6} dur={0.3} dim={0.3} /> : null}
        </React.Fragment>
      ))}
      <Node x={240} y={760} kind="person" label="you" t={1.2} />
      <Node x={700} y={560} kind="wrench" label="worker" t={2} color={BRIGHT} labelColor={BRIGHT} />
      <Progress x={700} y={700} w={150} t={2.4} value={bar} />
      <Node x={700} y={440} kind="question" t={4} r={36} color={RED} />
      <Box x={1300} y={600} w={520} h={84} t={5.5} color={qc} textColor={qc}>
        {answered ? "needs you: keep the old setting?" : "needs you: keep the old setting?"}
      </Box>
      <Line a={[760, 520]} b={[1040, 590]} t={6} dur={0.7} dashed />
      <Box x={1200} y={740} w={150} h={64} t={6.8}>
        yes
      </Box>
      <Box x={1400} y={740} w={150} h={64} t={7.2}>
        no
      </Box>
      <Line a={[296, 760]} b={[1122, 745]} t={8.2} dur={1.2} color={GREEN} />
      <Label x={1300} y={830} t={9.4} color={GREEN}>
        answered
      </Label>
    </>
  );
};

// ---------------------------------------------------------------- scene 7

const NoteCard: React.FC = () => <TaskCard w={60} h={42} />;

const Scene7: React.FC = () => {
  const s = useSec();
  const reads = s >= 11;
  return (
    <>
      <Node x={1560} y={520} kind="wrench" label="" t={1} r={56} />
      <Label x={1560} y={630} t={1.4} color={reads ? GREEN : RED}>
        {reads ? "reads the notes first" : "starts with nothing"}
      </Label>
      <Node x={240} y={330} kind="wrench" label="suggests a note" t={2} />
      <Node x={760} y={330} kind="crown" label="lead" t={3} />
      <Line a={[300, 330]} b={[700, 330]} t={3.4} dur={1.2} />
      <Mover times={[4.4, 6, 6.8, 7.2]} xs={[300, 740, 740, 740]} ys={[300, 330, 330, 330]} op={[0, 1, 1, 0]}>
        <NoteCard />
      </Mover>
      <Mover times={[4.7, 6.3, 7]} xs={[300, 760, 760]} ys={[330, 330, 330]} op={[0, 1, 0]}>
        <NoteCard />
      </Mover>
      <Mover times={[5, 6.6, 7.2, 8.6]} xs={[300, 780, 780, 940]} ys={[360, 340, 340, 640]} op={[0, 1, 1, 1]}>
        <NoteCard />
      </Mover>
      <Label x={900} y={490} t={6.8} color={LINE} size={20} w={420}>
        two skipped, one goes on
      </Label>
      <Box x={960} y={700} w={340} h={200} t={7.6}>
        <div style={{ paddingLeft: 24, alignSelf: "center", marginRight: "auto" }}>
          <GreyLines widths={[240, 200, 260, 180, 220]} gap={22} color={TEXT} />
        </div>
      </Box>
      <Label x={960} y={840} t={8} w={300}>
        org-mem
      </Label>
      <Line a={[1130, 650]} b={[1500, 560]} t={10} dur={1.4} color={reads ? GREEN : LINE} />
    </>
  );
};

// ---------------------------------------------------------------- scene 8

const Scene8: React.FC = () => {
  const names = ["bugs", "test gaps", "old packages"];
  const xs = [300, 620, 940];
  const dots = [
    [350, 770],
    [700, 790],
    [900, 760],
  ];
  const landed = [10.8, 11.6, 12.4];
  const s = useSec();
  return (
    <>
      <Node x={620} y={250} kind="clock" label="on a timer" t={1} r={50} />
      {names.map((n, i) => (
        <React.Fragment key={n}>
          <Node x={xs[i]} y={450} kind="binoculars" label={n} t={2.5 + i} r={48} />
        </React.Fragment>
      ))}
      <Box x={620} y={790} w={900} h={190} t={4.5}>
        <div style={{ position: "absolute", left: 40, top: 28 }}>
          <GreyLines widths={[320, 480, 220, 400, 360, 280, 440]} gap={18} />
        </div>
      </Box>
      {xs.map((x, i) => (
        <React.Fragment key={x}>
          <Line a={[x, 540]} b={[dots[i][0], dots[i][1] - 14]} t={6 + i * 0.5} dur={0.8} />
          <At t={6.9 + i * 0.5}>
            <div
              style={{
                position: "absolute",
                left: dots[i][0] - 6,
                top: dots[i][1] - 6,
                width: 12,
                height: 12,
                borderRadius: 6,
                background: RED,
              }}
            />
          </At>
          <Mover
            times={[8.2 + i * 0.5, 10 + i * 0.5]}
            xs={[dots[i][0], 1480]}
            ys={[dots[i][1], 480]}
            op={[1, 0.9]}
          >
            <TaskCard color={RED} w={44} h={30} />
          </Mover>
        </React.Fragment>
      ))}
      <Node x={1560} y={440} kind="crown" label="lead" t={9.8} />
      <Box x={1560} y={760} w={420} h={170} t={10.4}>
        {""}
      </Box>
      {landed.map((t, i) => (
        <At key={t} t={t}>
          <div style={{ position: "absolute", left: 1385 + i * 120, top: 725 }}>
            <TaskCard w={100} h={70} color={s >= t + 0.6 ? GREEN : TEXT} />
          </div>
        </At>
      ))}
      <Label x={1560} y={880} t={13} color={GREEN}>
        new tasks
      </Label>
    </>
  );
};

// ---------------------------------------------------------------- scene 9

const Scene9: React.FC = () => {
  const cycle = [
    { text: "evidence", x: 560, y: 280 },
    { text: "pattern", x: 860, y: 520 },
    { text: "change", x: 560, y: 760 },
    { text: "measure", x: 260, y: 520 },
  ];
  const arrows: [[number, number], [number, number]][] = [
    [[640, 318], [830, 483]],
    [[830, 557], [650, 723]],
    [[480, 723], [290, 557]],
    [[290, 483], [470, 318]],
  ];
  return (
    <>
      {cycle.map((c, i) => (
        <React.Fragment key={c.text}>
          <Box x={c.x} y={c.y} w={200} h={70} t={1 + i * 1.2}>
            {c.text}
          </Box>
          <Line a={arrows[i][0]} b={arrows[i][1]} t={1.8 + i * 1.2} dur={0.7} arrow />
        </React.Fragment>
      ))}
      <Node x={560} y={510} kind="eye" label="reflection scout: reads only" t={6} r={44} />
      <Box x={1290} y={380} w={420} h={80} t={8} color={RED} textColor={RED}>
        34% got a fix within 48 hours
      </Box>
      <Line a={[960, 505]} b={[1080, 410]} t={8.2} dur={0.6} color={RED} />
      <Box x={840} y={810} w={110} h={58} t={10.5}>
        no
      </Box>
      <Box x={960} y={810} w={110} h={58} t={10.2} color={GREEN} textColor={GREEN}>
        yes
      </Box>
      <Line a={[1015, 800]} b={[1250, 720]} t={12} dur={0.8} dashed />
      <Box x={1470} y={620} w={380} h={230} t={12.5}>
        <div style={{ position: "absolute", left: 30, top: 34 }}>
          <GreyLines widths={[250, 300, 210, 270]} gap={26} />
        </div>
      </Box>
      <At t={14.5}>
        <div style={{ position: "absolute", left: 1310, top: 665 }}>
          <div style={{ height: 2, width: 280, background: GREEN, marginTop: 100 }} />
        </div>
      </At>
      <Label x={1470} y={770} t={15} color={GREEN} w={400}>
        one line, your yes
      </Label>
    </>
  );
};

// ---------------------------------------------------------------- scene 10

const Scene10: React.FC = () => {
  const s = useSec();
  const lit = (t: number) => s >= t;
  const chips = [
    { text: "roles", t: 2 },
    { text: "pipeline", t: 4 },
    { text: "you decide", t: 6.5 },
    { text: "org-mem", t: 8 },
    { text: "scouts", t: 9.5 },
    { text: "self-improving", t: 11 },
  ];
  const pipe = ["board", "worker", "prep", "checker", "tests", "merge"];
  const allGreen = s >= 12.5;
  const gc = allGreen ? GREEN : LINE;
  return (
    <>
      <Node x={960} y={250} kind="crown" t={1} r={38} />
      <Label x={1050} y={250} t={1} size={20} w={100}>
        lead
      </Label>
      <Line a={[960, 290]} b={[960, 340]} t={1.3} dur={0.4} />
      <Node x={960} y={380} kind="board" t={1.4} r={38} />
      <Label x={1050} y={380} t={1.4} size={20} w={100}>
        board
      </Label>
      {[700, 960, 1220].map((x, i) => (
        <React.Fragment key={x}>
          <Line a={[960, 420]} b={[x, 480]} t={1.8} dur={0.4} />
          <Node x={x} y={510} kind="wrench" t={1.9 + i * 0.2} r={32} />
        </React.Fragment>
      ))}
      {pipe.map((p, i) => (
        <React.Fragment key={p}>
          <Box x={460 + i * 200} y={650} w={170} h={56} t={4 + i * 0.3} size={19} color={i === 3 ? gc : LINE}>
            {p}
          </Box>
          {i > 0 ? <Line a={[460 + (i - 1) * 200 + 85, 650]} b={[460 + i * 200 - 85, 650]} t={4.2 + i * 0.3} dur={0.3} /> : null}
        </React.Fragment>
      ))}
      <Box x={250} y={400} w={220} h={150} t={8}>
        <div style={{ position: "absolute", left: 30, top: 34 }}>
          <GreyLines widths={[150, 120, 160, 100]} gap={20} color={TEXT} />
        </div>
      </Box>
      <Label x={250} y={500} t={8.2} size={20} w={220}>
        org-mem
      </Label>
      <Line a={[360, 420]} b={[664, 495]} t={8.6} dur={0.6} dashed />
      <Node x={1300} y={210} kind="binoculars" t={9.5} r={30} />
      <Node x={1400} y={210} kind="binoculars" t={9.7} r={30} />
      <Line a={[1300, 240]} b={[1260, 480]} t={10} dur={0.6} dashed />
      <Node x={1640} y={420} kind="eye" t={11} r={38} />
      <At t={11.2}>
        <svg width={1920} height={1080} style={{ position: "absolute", left: 0, top: 0 }}>
          <circle cx={1640} cy={420} r={110} fill="none" stroke={LINE} strokeWidth={1.5} strokeDasharray="4 8" />
        </svg>
      </At>
      <Label x={1640} y={560} t={11.3} size={20}>
        reflect, change, measure
      </Label>
      {chips.map((c, i) => (
        <Box
          key={c.text}
          x={480 + i * 192}
          y={790}
          w={176}
          h={52}
          t={1}
          size={21}
          color={lit(c.t) ? GREEN : LINE}
          textColor={lit(c.t) ? BRIGHT : LINE}
        >
          {c.text}
        </Box>
      ))}
      <Node x={1740} y={800} kind="chat" label="same model" t={13.2} r={30} />
      <Label x={960} y={880} t={14} size={40} color={BRIGHT} w={400}>
        symcc
      </Label>
    </>
  );
};

// ---------------------------------------------------------------- the script

export type SceneDef = {
  id: string;
  heading: string;
  narration: string;
  seconds: number;
  Body: React.FC;
};

export const SCENES: SceneDef[] = [
  {
    id: "one-agent",
    heading: "ONE AGENT. ONE CHAT.",
    narration:
      "You ask a coding agent for a change. It works, and you wait. You watch every step, and you check everything it writes. One agent does one thing at a time.",
    seconds: 12,
    Body: Scene1,
  },
  {
    id: "more-agents-clash",
    heading: "SO ADD MORE AGENTS.",
    narration:
      "So you start more agents. Now they work at once, but in the same files. One changes a file while another is still editing it. Their work collides, and you have to sort it out.",
    seconds: 14,
    Body: Scene2,
  },
  {
    id: "factory-idea",
    heading: "BUILD A FACTORY INSTEAD.",
    narration:
      "A factory solves this. Work moves through stations, and each station has one job. Agents do the work. Fixed checks decide what gets through. People step in only when it matters. symcc runs your agents like this.",
    seconds: 16,
    Body: Scene3,
  },
  {
    id: "roles",
    heading: "GIVE EVERY AGENT A ROLE.",
    narration:
      "Every agent in symcc has a role. You talk to one lead. It turns your words into tasks on a board. Workers build the tasks, each with a role like tester, docs or security. A checker tries to break each change. Scouts look for new work.",
    seconds: 18,
    Body: Scene4,
  },
  {
    id: "pipeline",
    heading: "EVERY CHANGE TAKES THE SAME ROAD.",
    narration:
      "Each task takes the same road. A worker builds it in its own copy of the code, with a list of files it may change. symcc checks the files. The checker tries to break it. Your tests run. Only then does it merge. If the checker finds a problem, a new try fixes it.",
    seconds: 20,
    Body: Scene5,
  },
  {
    id: "you-stay-in-charge",
    heading: "YOU STAY IN CHARGE.",
    narration:
      "You stay in charge. Routine work stays quiet. When a worker needs a real decision, it asks. The task waits, and the question shows on the board. You answer there or in the chat, and the work goes on.",
    seconds: 15,
    Body: Scene6,
  },
  {
    id: "org-mem",
    heading: "LESSONS DON'T GET LOST.",
    narration:
      "A new agent starts fresh. It knows nothing the last one learned. So agents suggest short notes about the project. The lead keeps the useful ones. Every new agent reads them before it starts. We call this organizational memory.",
    seconds: 16,
    Body: Scene7,
  },
  {
    id: "proactive",
    heading: "IT FINDS WORK ON ITS OWN.",
    narration:
      "You don't have to find every problem yourself. Scouts run on a timer. They look for bugs, missing tests and old packages, even while you are away. They only read. What they find goes to the lead, who turns it into tasks.",
    seconds: 16,
    Body: Scene8,
  },
  {
    id: "improves-itself",
    heading: "THE ORGANIZATION IMPROVES ITSELF.",
    narration:
      "Some problems are not in the code. They are in how the agents work together. symcc runs a reflection scout once a day. It reads the task history and finds patterns. It suggests one small change, with a number to measure. You say yes or no. Each role's checklist gets better the same way, one line at a time.",
    seconds: 20,
    Body: Scene9,
  },
  {
    id: "all-together",
    heading: "SAME MODEL. ORGANIZED.",
    narration:
      "Put it all together. Roles. One road for every change. Questions only when they matter. Memory that is kept. Scouts that find work. And an organization that improves itself. It is the same model. Organized, it does far more.",
    seconds: 16,
    Body: Scene10,
  },
];

export const TOTAL_SECONDS = SCENES.reduce((n, s) => n + s.seconds, 0);

export const Scene: React.FC<{ def: SceneDef }> = ({ def }) => (
  <SceneFrame heading={def.heading} narration={def.narration} seconds={def.seconds}>
    <def.Body />
  </SceneFrame>
);
