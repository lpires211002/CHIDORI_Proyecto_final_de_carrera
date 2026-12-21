"""
Chidori · Etapa III · figuras de la revisión: curvatura del llenado y ajuste del asentamiento.

    python curvatura_robusta.py

Lee salidas/sesiones_etiquetadas.csv y salidas/series/ (los genera etiquetar.py) y escribe en
salidas/figuras/:
    16_curvatura_llenado.png     parábola, dos rectas, pendiente local y curvatura robusta
    17_ajuste_asentamiento.png   ajuste exponencial del asentamiento en dos sesiones
Imprime los conteos que se citan en la tesis (parábola, curvatura robusta con ventanas de 5, 10 y 15 min).

Curvatura robusta: pendiente local con Theil-Sen en ventanas centradas de W min (paso 1 min) sobre
medianas de 1 min de ΔZ entre el basal y la marca M; la curvatura es la pendiente de Theil-Sen de
esa pendiente local frente al tiempo (%/h²). Negativa = la caída se acelera. Solo sesiones con
llenado ≥ 3W min.
"""
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from scipy import stats, optimize

BASE = Path(__file__).resolve().parent
SAL = BASE / "salidas"
FIG = SAL / "figuras"
FIG.mkdir(parents=True, exist_ok=True)

plt.rcParams.update({"font.size": 9, "axes.labelsize": 9, "axes.titlesize": 9, "legend.fontsize": 7,
                     "xtick.labelsize": 7, "ytick.labelsize": 7, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.titlelocation": "left", "legend.frameon": False,
                     "savefig.dpi": 400, "savefig.bbox": "tight"})

ses = pd.read_csv(SAL / "sesiones_etiquetadas.csv")
A = ses[ses["apta"] == "si"].copy()
A["etq"] = A["paciente"] + " s" + A["nro_sesion"].map(lambda x: "/n" if pd.isna(x) else str(int(x)))


def grilla(r, paso=10):
    s = pd.read_csv(SAL / "series" / f"{r.session_id}.csv.gz")
    t, z, tend = s["t_s"].to_numpy(float), s["z_ohm"].to_numpy(float), s["tendencia_ohm"].to_numpy(float)
    art = s["artefacto"].to_numpy().astype(bool)
    bordes = np.arange(t[0], t[-1] + paso, paso)
    idx = np.clip(np.digitize(t, bordes) - 1, 0, len(bordes) - 2)
    agg = (pd.DataFrame({"i": idx, "z": np.where(art, np.nan, z)}).groupby("i")["z"]
           .agg(["median", "size"]).reindex(range(len(bordes) - 1)))
    tc = bordes[:-1] + paso / 2
    g = pd.DataFrame({"session_id": r.session_id, "t_s": tc})
    g["z_tend"] = np.where(agg["size"].isna().to_numpy(), np.nan, np.interp(tc, t, tend))
    g["t_min"] = (tc - t[0]) / 60
    g["t_rel_min"] = (tc - r.t_basal_s) / 60
    g["dz_pct"] = 100 * (g["z_tend"] - r.z0_ohm) / r.z0_ohm
    g["en_llenado"] = (tc >= r.t_basal_s) & (tc <= r.t_fin_s)
    return g


GA = pd.concat([grilla(r) for r in A.itertuples()], ignore_index=True)


def minuto(sid):
    g = GA[(GA["session_id"] == sid) & GA["en_llenado"]].dropna(subset=["dz_pct"])
    m = g.groupby(np.floor(g["t_rel_min"]).astype(int)).agg(t=("t_rel_min", "mean"), y=("dz_pct", "median"))
    return m["t"].to_numpy(), m["y"].to_numpy()


def curv_parabola(sid):
    g = GA[(GA["session_id"] == sid) & GA["en_llenado"]].dropna(subset=["dz_pct"])
    return np.nan if len(g) < 60 else np.polyfit(g["t_rel_min"] / 60, g["dz_pct"], 2)[0]


def pend_local(t, y, W):
    tc, sl = [], []
    for c in np.arange(t.min() + W / 2, t.max() - W / 2 + 1e-9, 1.0):
        m = (t >= c - W / 2) & (t <= c + W / 2)
        if m.sum() >= 0.8 * W:
            tc.append(c)
            sl.append(60 * stats.theilslopes(y[m], t[m])[0])
    return np.array(tc), np.array(sl)


def curv_robusta(sid, W):
    t, y = minuto(sid)
    if len(t) < 3 * W:
        return np.nan
    tc, sl = pend_local(t, y, W)
    return np.nan if len(tc) < W else 60 * stats.theilslopes(sl, tc)[0]


def tramos(sid, tm=5):
    t, y = minuto(sid)
    n = len(t)
    best = (np.inf, None, None)
    for c in t[tm:-tm]:
        X = np.column_stack([np.ones(n), t, np.maximum(0, t - c)])
        b = np.linalg.lstsq(X, y, rcond=None)[0]
        sse = np.sum((y - X @ b) ** 2)
        if sse < best[0]:
            best = (sse, c, b)
    return best[1], best[2]


A["beta2"] = A["session_id"].map(curv_parabola)
k, n = int((A["beta2"] > 0).sum()), int(A["beta2"].notna().sum())
print(f"Parábola: se frena en {k} de {n} (p = {stats.binomtest(k, n, .5).pvalue:.2f})")
for W in (5, 10, 15):
    A[f"kap{W}"] = A["session_id"].map(lambda s: curv_robusta(s, W))
    v = A.dropna(subset=[f"kap{W}"])
    ka = int((v[f"kap{W}"] < 0).sum())
    med = v.groupby("paciente")[f"kap{W}"].median()
    pa = int((med < 0).sum())
    print(f"Curvatura robusta W = {W} min: se acelera en {ka} de {len(v)} sesiones "
          f"(p = {stats.binomtest(ka, len(v), .5).pvalue:.2f}); mediana negativa en {pa} de {len(med)} "
          f"participantes (p = {stats.binomtest(pa, len(med), .5).pvalue:.2f})")
import statsmodels.api as sm  # noqa: E402  test de β2 con errores robustos a la autocorrelación

sig = []
for s in A["session_id"]:
    t, y = minuto(s)
    if len(t) < 10:
        continue
    th = t / 60
    ml = sm.OLS(y, sm.add_constant(th)).fit()
    mq = sm.OLS(y, sm.add_constant(np.column_stack([th, th ** 2]))).fit(cov_type="HAC", cov_kwds={"maxlags": 5})
    sig.append((mq.params[2], mq.pvalues[2], mq.rsquared - ml.rsquared))
sig = np.array(sig)
m = sig[:, 1] < 0.05
print(f"β2 ≠ 0 (Newey-West, 5 rezagos) en {int(m.sum())} de {len(sig)} sesiones: se frena en "
      f"{int((m & (sig[:, 0] > 0)).sum())} y se acelera en {int((m & (sig[:, 0] < 0)).sum())}; "
      f"mejora mediana del R² al agregar el término cuadrático = {np.median(sig[:, 2]):.3f}")
ambos = A[["beta2", "kap10"]].dropna()
print(f"Signo de la parábola y de la curvatura robusta (W = 10) coincide en "
      f"{int((np.sign(ambos['beta2']) == np.sign(ambos['kap10'])).sum())} de {len(ambos)}")

# ── Figura 16 ───────────────────────────────────────────────────────────────
EJ = {"acelera": "P-007 s4", "frena": "P-008 s3"}
COLE = {"acelera": "#1f5fa8", "frena": "#c46a00"}
sid = {k: A.loc[A["etq"] == v, "session_id"].iloc[0] for k, v in EJ.items()}
fig, axs = plt.subplots(2, 2, figsize=(5.95, 4.7))
for ax, (k, s) in zip(axs[0], sid.items()):
    t, y = minuto(s)
    ax.plot(t, y, "o", ms=2.2, color=COLE[k], alpha=.55, mec="none", label="medianas de 1 min")
    tt = np.linspace(t.min(), t.max(), 200)
    ax.plot(tt, np.polyval(np.polyfit(t, y, 2), tt), "--", color="k", lw=1, label="parábola")
    c, b = tramos(s)
    ax.plot(tt, np.column_stack([np.ones_like(tt), tt, np.maximum(0, tt - c)]) @ b, "-", color="#555555",
            lw=1.2, label="dos rectas")
    ax.axvline(c, color="#999999", lw=.6, ls=":")
    ax.set_xlabel("tiempo desde el basal (min)")
    ax.set_ylabel("ΔZ (%)")
    ax.set_title(f"{EJ[k]}: la caída se {k}")
    ax.margins(0.04)
axs[0, 0].legend(loc="lower left", handlelength=1.6)
ax = axs[1, 0]
for k, s in sid.items():
    t, y = minuto(s)
    tc, sl = pend_local(t, y, 10)
    ax.plot(tc, sl, color=COLE[k], lw=1.4)
    ax.text(tc[-1] + 1, sl[-1], EJ[k], color=COLE[k], fontsize=7, va="center")
ax.axhline(0, color="k", lw=.6)
ax.set_xlabel("tiempo desde el basal (min)")
ax.set_ylabel("pendiente local (%/h)")
ax.set_title("Pendientes locales opuestas")
ax.margins(0.04)
ax.set_xlim(right=ax.get_xlim()[1] + 14)
ax = axs[1, 1]
v = A.dropna(subset=["kap10"])
parts = sorted(v["paciente"].unique())
rng = np.random.default_rng(1)
for i, p in enumerate(parts):
    vv = v[v["paciente"] == p]
    cols = [COLE["acelera"] if e == EJ["acelera"] else COLE["frena"] if e == EJ["frena"] else "#7a7a7a"
            for e in vv["etq"]]
    ax.scatter(i + rng.uniform(-.12, .12, len(vv)), vv["kap10"], s=12, c=cols, zorder=3, edgecolor="none")
    ax.plot([i - .25, i + .25], [vv["kap10"].median()] * 2, color="k", lw=1.4, zorder=2)
ax.axhline(0, color="k", lw=.6)
ax.set_xticks(range(len(parts)))
ax.set_xticklabels([p.replace("P-0", "P") for p in parts])
ax.set_xlabel("participante")
ax.set_ylabel("curvatura robusta (%/h²)")
ax.set_title(f"Se acelera en {int((v['kap10'] < 0).sum())} de {len(v)} sesiones")
ax.margins(0.06)
ax.text(0.98, 0.04, "< 0: se acelera\n> 0: se frena", transform=ax.transAxes, ha="right", va="bottom",
        fontsize=7, color="#6B6B6B")
for ax, l in zip(axs.flat, "abcd"):
    ax.text(-0.18, 1.02, l, transform=ax.transAxes, fontsize=10, fontweight="bold", va="bottom")
fig.tight_layout()
fig.savefig(FIG / "16_curvatura_llenado.png")
plt.close(fig)

# ── Figura 17 ───────────────────────────────────────────────────────────────
f = lambda t, c, a, tau: c + a * np.exp(-t / tau)
EX = {"buena": "P-005 s1", "mala": "P-007 s1"}
fig, axs = plt.subplots(1, 2, figsize=(5.95, 2.5))
for ax, (k, e) in zip(axs, EX.items()):
    r = A[A["etq"] == e].iloc[0]
    g = GA[(GA["session_id"] == r["session_id"]) & (GA["t_min"] <= 15)].dropna(subset=["z_tend"])
    t, y = g["t_min"].to_numpy(), 100 * (g["z_tend"].to_numpy() / r["z0_ohm"] - 1)
    sst = np.sum((y - y.mean()) ** 2)
    r2l = 1 - np.sum((y - np.polyval(np.polyfit(t, y, 1), t)) ** 2) / sst
    p, _ = optimize.curve_fit(f, t, y, p0=[y[-1], y[0] - y[-1], 3], bounds=([-30, -30, .2], [30, 30, 60]),
                              maxfev=20000)
    r2e = 1 - np.sum((y - f(t, *p)) ** 2) / sst
    ax.axvspan(10, 11, color="#cfe0f3", lw=0, zorder=0, label="ventana del basal")
    ax.plot(t, y, "o", ms=2, color="#7a7a7a", mec="none", label="tendencia (10 s)")
    tt = np.linspace(0, 15, 200)
    ax.plot(tt, f(tt, *p), "-", color="#1f5fa8", lw=1.4, label="exponencial")
    ax.plot(tt, np.polyval(np.polyfit(t, y, 1), tt), "--", color="k", lw=1, label="recta")
    tau_txt = f"τ = {p[2]:.1f} min".replace(".", ",") if k == "buena" else "τ en el límite (60 min)"
    txt = f"R² exponencial = {r2e:.3f}\nR² recta = {r2l:.3f}\n".replace(".", ",") + tau_txt
    if k == "buena":
        ax.text(0.97, 0.62, txt, transform=ax.transAxes, ha="right", va="top", fontsize=7)
    else:
        ax.text(0.03, 0.05, txt, transform=ax.transAxes, ha="left", va="bottom", fontsize=7)
    ax.set_xlabel("tiempo desde el inicio (min)")
    ax.set_ylabel("ΔZ (%)")
    ax.set_title(f"{e}: {'transitorio exponencial' if k == 'buena' else 'sin forma de transitorio'}")
    ax.margins(0.04)
axs[0].legend(loc="upper right", handlelength=1.6)
for ax, l in zip(axs, "ab"):
    ax.text(-0.18, 1.02, l, transform=ax.transAxes, fontsize=10, fontweight="bold", va="bottom")
fig.tight_layout()
fig.savefig(FIG / "17_ajuste_asentamiento.png")
plt.close(fig)
print(f"Figuras en {FIG}")
