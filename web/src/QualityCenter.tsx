import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ListChecks,
  History,
  Upload,
  Trash2,
  Archive,
  Beaker,
  CheckCircle2,
  Circle,
  Download,
  FileText,
  FlaskConical,
  Play,
  RotateCw,
  Square,
  X,
  XCircle,
} from "lucide-react";
import {
  cases,
  groups,
  type Audit,
  type Sample,
  type Summary,
  type Check,
  type Settings,
} from "./quality";
import QualityWorker from "./quality.worker?worker&inline";
import version from "../../VERSION?raw";
import "./quality.css";
import { Verification } from "./Verification";
import type { Comparison } from "./types";
import {
  key,
  loadLibrary,
  merge,
  parseLibrary,
  type Regression,
} from "./regression";
type Props = {
  samples: Sample[];
  src: string;
  file: string;
  mask: number;
  url: string;
  binary?: string;
};
type Action = "test" | "pack" | "profile" | "verify" | "replay";
import { save, Profile, Ribbon, Preview } from "./QualityDetails";
export function QualityCenter({
  src,
  file,
  mask,
  url,
  binary,
  samples,
}: Props) {
  const dlg = useRef<HTMLDialogElement>(null),
    work = useRef<Worker>();
  const [tab, page] = useState(0),
    [seed, seedTo] = useState("20261217"),
    [count, countTo] = useState("64"),
    [custom, include] = useState(false),
    [out, expect] = useState("");
  const [library, setLibrary] = useState<Regression[]>(loadLibrary),
    [replay, setReplay] = useState<Check[]>(),
    [verified, setVerified] = useState<Comparison>(),
    [useCurrent, setCurrent] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  function persist(next: Regression[]) {
    setLibrary(next);
    setReplay(undefined);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      warn("浏览器无法保存，请导出回归库以便下次重跑。");
    }
  }
  const [busy, busyTo] = useState<Action>(),
    [error, warn] = useState(""),
    [progress, update] = useState({ n: 0, total: 1, label: "", failed: 0 });
  const [report, finish] = useState<Summary>(),
    [html, setHtml] = useState(""),
    [zip, setZip] = useState<Blob>(),
    [profile, measured] = useState<Audit>();
  const [filter, group] = useState("全部"),
    [picked, pick] = useState(0);
  const valid =
    /^\d{1,10}$/.test(seed) &&
    +seed <= 4294967295 &&
    /^\d+$/.test(count) &&
    +count <= 500;
  const settings: Settings = useMemo(
    () => ({
      seed: +seed,
      count: valid ? +count : 0,
      custom: custom ? { src, out } : undefined,
    }),
    [seed, count, valid, custom, src, out],
  );
  const list = useMemo(() => cases(samples, settings), [samples, settings]);
  useEffect(() => {
    finish(undefined);
    setHtml("");
    setZip(undefined);
    group("全部");
    pick(0);
    warn("");
  }, [settings, mask]);
  useEffect(() => {
    setVerified(undefined);
    measured(undefined);
  }, [src, mask]);
  useEffect(() => () => work.current?.terminate(), []);
  function stop() {
    work.current?.terminate();
    work.current = undefined;
    busyTo(undefined);
  }
  function launch(action: Action) {
    stop();
    warn("");
    busyTo(action);
    update({ n: 0, total: 1, label: "加载编译器", failed: 0 });
    if (action === "verify") setVerified(undefined);
    if (action === "replay") setReplay(undefined);
    if (action === "test" || action === "pack") {
      page(0);
      finish(undefined);
      setZip(undefined);
      group("全部");
      pick(0);
      setHtml("");
    }
    let w: Worker;
    try {
      w = new QualityWorker();
    } catch {
      warn("无法启动验收线程，请检查浏览器设置后重试。");
      stop();
      return;
    }
    w.onmessageerror = () => {
      if (work.current === w) {
        warn("验收结果读取失败，请重试。");
        stop();
      }
    };
    work.current = w;
    w.onerror = (e) => {
      e.preventDefault();
      if (work.current === w) {
        warn(e.message || "无法加载工作线程");
        stop();
      }
    };
    w.onmessage = ({ data: d }) => {
      if (work.current !== w) return;
      if (d.n) {
        update((v) => ({ ...d, failed: v.failed + Number(!!d.bad) }));
        return;
      }
      stop();
      if (d.failure) {
        warn(d.failure);
        return;
      }
      if (d.measured) {
        measured(d.measured);
        return;
      }
      if (d.verified) {
        setVerified(d.verified);
        return;
      }
      if (d.replayed) {
        setReplay(d.replayed);
        return;
      }
      const result: Summary = d.report;
      const failed = result.checks.filter(
        (c) =>
          c.id &&
          c.id !== "limit" &&
          c.id !== "incomplete" &&
          c.id !== "engine",
      );
      if (failed.length) persist(merge(library, failed));
      finish(result);
      setHtml(d.html);
      const bad = result.checks.findIndex((c) => c.id);
      if (bad >= 0) {
        group("失败");
        pick(bad);
      }
      if (d.zip) {
        setZip(d.zip);
        save("MiniC-验收材料.zip", d.zip);
      }
    };
    try {
      w.postMessage({
        action,
        url,
        binary,
        samples,
        src,
        settings,
        library: action === "replay" ? library : [],
        mask: action === "verify" && !useCurrent ? 65535 : mask || 255,
      });
    } catch {
      warn("无法提交验收任务，请重试。");
      stop();
    }
  }
  const rows: Check[] =
    report?.checks ??
    list.map((c) => ({ ...c, id: "", ms: 0, mask: 0, budget: 8, detail: "" }));
  const bad = rows.filter((c) => c.id).length;
  const visible = rows
    .map((c, i) => ({ c, i }))
    .filter(
      ({ c }) =>
        filter === "全部" || (filter === "失败" ? c.id : c.group === filter),
    );
  const active = visible.find((x) => x.i === picked) ?? visible[0];
  const config =
    mask === 65535
      ? "O3"
      : mask === 115
        ? "O1"
        : !mask || mask === 255
          ? "O2"
          : "掩码 " + mask;
  return (
    <>
      <button
        title="测试与验收"
        className="qaLaunch"
        aria-haspopup="dialog"
        onClick={() => dlg.current?.showModal()}
      >
        <FlaskConical />
        <span>测试与验收</span>
      </button>
      {createPortal(
        <dialog
          className="qa"
          ref={dlg}
          aria-label="测试与验收"
          onClose={() => {
            if (busy) {
              stop();
              warn("已停止运行。");
            }
          }}
        >
          <div className="qaTop">
            <FlaskConical />
            <strong>测试与验收</strong>
            <small>v{version.trim()}</small>
            <div className="spacer" />
            <button title="关闭测试与验收" onClick={() => dlg.current?.close()}>
              <X />
            </button>
          </div>
          <div className="qaTabs" role="group" aria-label="验收视图">
            {["测试中心", "编译性能", "验收材料", "逐阶段验证", "回归库"].map(
              (x, i) => (
                <button
                  key={x}
                  disabled={!!busy}
                  className={tab === i ? "on" : ""}
                  aria-pressed={tab === i}
                  onClick={() => {
                    if (i !== tab)
                      dlg.current?.querySelector(".qaScroll")?.scrollTo(0, 0);
                    page(i);
                    warn("");
                    if (i === 1 && !profile) launch("profile");
                    if (i === 3 && !verified) launch("verify");
                  }}
                >
                  {
                    [
                      <Beaker />,
                      <Activity />,
                      <Archive />,
                      <ListChecks />,
                      <History />,
                    ][i]
                  }
                  {x}
                </button>
              ),
            )}
          </div>
          <div className="qaScroll" key={tab}>
            <div className="qaActions">
              {tab === 3 ? (
                <>
                  <strong>
                    {file}　·　O0 与 {useCurrent ? config : "O3"}
                  </strong>
                  <div className="spacer" />
                  {config !== "O3" && (
                    <label>
                      <input
                        type="checkbox"
                        checked={useCurrent}
                        disabled={!!busy}
                        onChange={(e) => {
                          setCurrent(e.target.checked);
                          setVerified(undefined);
                        }}
                      />
                      用当前配置 {config}
                    </label>
                  )}
                  {verified && (
                    <button
                      className="qaBorder"
                      onClick={() =>
                        save(
                          "逐阶段验证.json",
                          JSON.stringify(
                            {
                              src,
                              mask: useCurrent ? mask || 255 : 65535,
                              budget: 8,
                              comparison: verified,
                            },
                            null,
                            2,
                          ),
                        )
                      }
                    >
                      <Download />
                      下载验证记录
                    </button>
                  )}
                  <button
                    className="qaPrimary"
                    disabled={!!busy}
                    onClick={() => launch("verify")}
                  >
                    <Play />
                    开始验证
                  </button>
                </>
              ) : tab === 4 ? (
                <>
                  <strong>
                    已保存 {library.length} 项
                    {replay
                      ? " · " + replay.filter((c) => !c.id).length + " 项通过"
                      : ""}
                  </strong>
                  <div className="spacer" />
                  <input
                    ref={upload}
                    type="file"
                    aria-label="选择回归库文件"
                    accept=".json"
                    hidden
                    disabled={!!busy}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      try {
                        warn("");
                        persist(merge(library, parseLibrary(await f.text())));
                      } catch {
                        warn("请导入工作台导出的回归库 JSON 文件。");
                      }
                    }}
                  />
                  <button
                    className="qaBorder"
                    disabled={!!busy}
                    onClick={() => upload.current?.click()}
                  >
                    <Upload />
                    导入回归库
                  </button>
                  <button
                    className="qaBorder"
                    disabled={!library.length}
                    onClick={() =>
                      save(
                        "MiniC-回归库.json",
                        JSON.stringify(library, null, 2),
                      )
                    }
                  >
                    <Download />
                    导出回归库
                  </button>
                  <button
                    className="qaPrimary"
                    disabled={!library.length || !!busy}
                    onClick={() => launch("replay")}
                  >
                    <Play />
                    重跑回归库
                  </button>
                </>
              ) : tab === 1 ? (
                <>
                  <strong>
                    {file}　·　O0 与 {config}
                  </strong>
                  <div className="spacer" />
                  <button
                    className="qaPrimary"
                    disabled={!!busy}
                    onClick={() => launch("profile")}
                  >
                    <RotateCw />
                    重新测量
                  </button>
                </>
              ) : (
                <>
                  {tab === 0 ? (
                    <>
                      <label>
                        随机种子
                        <input
                          disabled={!!busy}
                          value={seed}
                          inputMode="numeric"
                          onChange={(e) => seedTo(e.target.value)}
                        />
                      </label>
                      <label>
                        随机数量
                        <input
                          disabled={!!busy}
                          value={count}
                          inputMode="numeric"
                          onChange={(e) => countTo(e.target.value)}
                        />
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          disabled={!!busy}
                          checked={custom}
                          onChange={(e) => include(e.target.checked)}
                        />
                        加入当前源码
                      </label>
                    </>
                  ) : (
                    <strong>课程设计验收包</strong>
                  )}
                  <div className="spacer" />
                  {report && (
                    <button
                      className="qaBorder"
                      onClick={() => save("自动化测试报告.html", html)}
                    >
                      <FileText />
                      下载报告
                    </button>
                  )}
                  {tab === 0 && (
                    <button
                      className="qaPrimary"
                      disabled={!!busy || !valid}
                      onClick={() => launch("test")}
                    >
                      <Play />
                      运行全部测试
                    </button>
                  )}
                  <button
                    className={tab ? "qaPrimary" : "qaBorder"}
                    disabled={!!busy || !valid}
                    onClick={() => launch("pack")}
                  >
                    <Archive />
                    导出验收包
                  </button>
                </>
              )}
            </div>
            {!tab && custom && (
              <label className="qaExpected">
                预期程序输出
                <input
                  aria-label="预期程序输出"
                  disabled={!!busy}
                  value={out}
                  placeholder="多行用空格分隔，无输出时留空"
                  onChange={(e) => expect(e.target.value)}
                />
                <span>{file}</span>
              </label>
            )}
            {((!valid && (tab === 0 || tab === 2)) || error) && (
              <div className="qaInfo qaFail" role="alert">
                {error ||
                  "请输入 0 到 4294967295 的整数种子，随机数量可选 0 到 500。"}
              </div>
            )}
            {busy && (
              <div className="qaProgress" role="status">
                <progress max={progress.total} value={progress.n} />
                <span>
                  {progress.label}　{progress.n} / {progress.total}
                </span>
                <button
                  onClick={() => {
                    stop();
                    warn("已停止运行。");
                  }}
                >
                  <Square />
                  停止
                </button>
              </div>
            )}
            {tab === 3 ? (
              <>
                {verified && <Verification result={verified} />}
                <div className="qaNote">
                  按实际顺序累积启用优化，每一步都与 O0 比较，并对照栈式 VM 和
                  RV32IM。遇到差异或执行上限时停止对照。异常会核对错误码、位置及此前输出。
                </div>
                <div className="qaNote">
                  结构检查涵盖临时变量、控制流、SSA 定义、支配关系、φ
                  输入、寄存器与栈帧。当前验证使用 8 个可分配寄存器。
                </div>
              </>
            ) : tab === 4 ? (
              <>
                <div className="qaNote">
                  测试失败时，原始输入、预期、配置和缩减结果会保存在本机。重跑使用原始源码和当时的配置。清除浏览器数据或移动离线文件前，请先导出备份。
                </div>
                {!library.length && (
                  <div className="qaInfo">暂无回归用例。可以导入已有记录。</div>
                )}
                {library.map((item, i) => (
                  <div key={i} className="qaBox qaStored">
                    <div className="qaCap">
                      <strong>
                        {item.name}　
                        {item.seed != null ? "种子 " + item.seed : ""}
                      </strong>
                      <span>
                        掩码 {item.mask}　寄存器 {item.budget}
                      </span>
                      <b className={replay?.[i].id ? "qaFail" : "qaPass"}>
                        {replay
                          ? replay[i].id
                            ? "仍有差异"
                            : "通过"
                          : "待重跑"}
                      </b>
                      <button
                        disabled={!!busy}
                        title="移除此例"
                        onClick={() =>
                          persist(library.filter((_, j) => i !== j))
                        }
                      >
                        <Trash2 />
                        移除
                      </button>
                    </div>
                    <details>
                      <summary>查看源码和预期</summary>
                      <div className="qaPreview">
                        <Preview
                          c={
                            replay?.[i] ?? {
                              ...item,
                              ms: 0,
                              id: "",
                              detail: "",
                            }
                          }
                        />
                      </div>
                    </details>
                  </div>
                ))}
              </>
            ) : tab === 1 ? (
              profile && <Profile a={profile} />
            ) : tab === 2 ? (
              <div className="qaPack">
                <div className="qaBox">
                  <div className="qaCap">
                    <strong>基础验收</strong>
                    <span>01 – 03</span>
                  </div>
                  <p>
                    算术表达式、条件分支、循环控制各有独立文件夹，保留源程序、Token
                    序列、符号表、AST、三地址码、控制流图、目标代码和执行结果。
                  </p>
                  <div className="qaCap">
                    <strong>扩展功能示例</strong>
                    <span>04 – 23</span>
                  </div>
                  <p>
                    另存优化前后的控制流图、栈式指令和 RV32IM 汇编。所有 SVG
                    可独立打开或插入报告。
                  </p>
                </div>
                <div className="qaBox">
                  <div className="qaCap">
                    <strong>实测报告</strong>
                    <span>HTML · JSON</span>
                  </div>
                  <p>
                    导出时按测试中心当前配置重新运行全部 {rows.length}{" "}
                    项测试。优化对比报告逐例列出指令变化、VM
                    数据峰值和各阶段收益，测试报告记录预期、实际表现和失败输入。
                  </p>
                  <p>
                    内置示例使用原文。
                    {custom
                      ? "已勾选当前源码，测试报告会附上这份源码。"
                      : "当前编辑器的个人草稿不会写入验收包。"}
                    材料均在本机生成。请解压后打开 HTML。
                  </p>
                </div>
              </div>
            ) : (
              <>
                {!!zip && (
                  <div className="qaProgress">
                    <CheckCircle2 />
                    已生成验收包{" "}
                    <button onClick={() => save("MiniC-验收材料.zip", zip)}>
                      <Download />
                      重新下载
                    </button>
                  </div>
                )}
                <Ribbon
                  values={[
                    [
                      report ? "通过用例" : "测试用例",
                      report
                        ? rows.length - bad + " / " + rows.length
                        : rows.length,
                      report ? "本次测试已完成" : "示例、诊断与随机程序",
                    ],
                    [
                      "失败用例",
                      report ? bad : busy ? progress.failed : "—",
                      "自动缩减并存入回归库",
                    ],
                    [
                      "优化差分",
                      report
                        ? rows.filter((r) => r.optimized != null).length
                        : "O0 ↔ O1–3",
                      "核对输出、顶层值与异常",
                    ],
                    [
                      "双后端",
                      report
                        ? rows.filter((r) => r.rv != null).length * 2
                        : "VM ↔ RV",
                      "原始与优化目标分别检查",
                    ],
                  ]}
                />
                <div className="qaPair">
                  <div className="qaBox">
                    <div className="qaFilters">
                      {[
                        "全部",
                        ...groups.filter((x) => x !== "自定义" || custom),
                        "失败",
                      ].map((g) => (
                        <button
                          key={g}
                          onClick={() => {
                            group(g);
                            pick(-1);
                          }}
                          className={filter === g ? "on" : ""}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                    <div className="qaCase qaLegend">
                      <span>测试用例</span>
                      <span>状态</span>
                      <span>VM 步数</span>
                      <span>耗时 ms</span>
                    </div>
                    <div className="qaRows" key={filter}>
                      {visible.map(({ c, i }) => (
                        <button
                          key={i}
                          className={
                            "qaCase " + (active?.i === i ? "picked" : "")
                          }
                          onClick={() => pick(i)}
                        >
                          <span>{c.name}</span>
                          <span
                            className={
                              c.id ? "qaFail" : c.detail ? "qaPass" : ""
                            }
                          >
                            {c.id ? (
                              <>
                                <XCircle />
                                失败
                              </>
                            ) : c.detail ? (
                              <>
                                <CheckCircle2 />
                                通过
                              </>
                            ) : (
                              <>
                                <Circle />
                                待测
                              </>
                            )}
                          </span>
                          <code>{c.optimized ?? "—"}</code>
                          <code>{c.detail ? c.ms.toFixed(2) : "—"}</code>
                        </button>
                      ))}
                      {!visible.length && (
                        <div className="qaNote">
                          {report ? "此分类没有用例" : "运行测试后可查看结果"}
                        </div>
                      )}
                    </div>
                  </div>
                  <div key={active?.i} className="qaBox qaPreview">
                    {active ? (
                      <Preview c={active.c} />
                    ) : (
                      <div className="qaNote">选择其他分类查看输入。</div>
                    )}
                  </div>
                </div>
                <div className="qaNote">
                  {report
                    ? report.when +
                      "　·　" +
                      report.elapsed.toFixed(1) +
                      " ms　·　"
                    : ""}
                  失败样例保存在本机回归库。可执行程序在优化前后各运行栈式 VM 和
                  RV32IM。编译错误用例核对诊断编号。各项耗时包含测试与对照开销。
                </div>
              </>
            )}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
