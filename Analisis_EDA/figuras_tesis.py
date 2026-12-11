"""Figuras del análisis en el formato del escrito (Escrito PFC/figuras/EDA/).

Lee lo que deja pipeline_etapa3.ipynb en salidas/ y no recalcula nada:
    salidas/sesiones_etiquetadas.csv   salidas/eventos_analizados.csv
    salidas/series/<sid>.csv.gz        salidas/pipeline/serie_grilla.csv.gz
    salidas/pipeline/escalones.csv

Uso (después de correr el notebook):
    python figuras_tesis.py            → salidas/figuras/tesis/*.png
    python figuras_tesis.py --base D   → usa D/salidas (para probar con datos sintéticos)

Formato: sin título general ni etiquetas internas del código, ejes en
castellano con mayúscula inicial y unidades, coma decimal, una sola leyenda
y tamaño pensado para ocupar el ancho del texto (~16 cm).
"""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Patch
from matplotlib.ticker import FuncFormatter

ANCHO_TEXTO_IN = 6.3           # ancho del texto del escrito, en pulgadas

ESTILO = {
    "font.family": "serif",
    "font.serif": ["CMU Serif", "Computer Modern Roman", "Latin Modern Roman", "DejaVu Serif"],
    "mathtext.fontset": "cm",
    "font.size": 9, "axes.titlesize": 9, "axes.labelsize": 9,
    "xtick.labelsize": 8, "ytick.labelsize": 8, "legend.fontsize": 8,
    "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "grid.alpha": .25, "grid.linewidth": .5,
    "legend.frameon": False, "savefig.dpi": 300,
}

COLORES = {"cruda": "0.72", "artefacto": "tab:red", "tendencia": "k", "basal": "tab:green",
           "final": "tab:purple", "toma": "tab:blue", "marca": "tab:orange", "deseo": "tab:purple"}

coma = FuncFormatter(lambda x, _: f"{x:g}".replace(".", ",").replace("-", "−"))


def guardar(fig, carpeta, nombre):
    carpeta.mkdir(parents=True, exist_ok=True)
    fig.savefig(carpeta / f"{nombre}.png", bbox_inches="tight")
    plt.close(fig)
    print(f"  {nombre}.png")


def cargar(sal):
    ses = pd.read_csv(sal / "sesiones_etiquetadas.csv")
    ses["fecha_local"] = pd.to_datetime(ses["fecha"], utc=True)
    ses["etiqueta"] = [f"{p} s{int(n)}" if pd.notna(n) else f"{p} s/n"
                       for p, n in zip(ses["paciente"], ses["nro_sesion"])]
    ev = pd.read_csv(sal / "eventos_analizados.csv")
    g = pd.read_csv(sal / "pipeline" / "serie_grilla.csv.gz")
    esc = pd.read_csv(sal / "pipeline" / "escalones.csv")
    return ses, ev, g, esc


# ── Figura 02 · ejemplos de preprocesamiento ────────────────────────────────
def panel_sesion(ax, r, serie, g, ev, esc):
    m = lambda t: np.asarray(t, float) / 60
    ax.plot(m(serie["t_s"]), serie["z_ohm"], color=COLORES["cruda"], lw=.4, zorder=1)
    a = serie["artefacto"] == 1
    ax.plot(m(serie["t_s"][a]), serie["z_ohm"][a], ".", color=COLORES["artefacto"], ms=1.2, zorder=2)
    ax.plot(m(g["t_s"]), g["z_tend"], color=COLORES["tendencia"], lw=1, zorder=3)
    ax.axvspan(m(r["t_basal_s"]), m(r["t_basal_s"] + 60), color=COLORES["basal"], alpha=.25, lw=0)
    ax.axvspan(m(r["t_fin_s"] - 90), m(r["t_fin_s"] - 30), color=COLORES["final"], alpha=.25, lw=0)
    for kind, c, ls in [("water", COLORES["toma"], "-"), ("mark", COLORES["marca"], "--"),
                        ("void", COLORES["deseo"], ":")]:
        for x in ev.loc[ev["kind"] == kind, "elapsed_time"]:
            ax.axvline(m(x), color=c, ls=ls, lw=.7, alpha=.85, zorder=0)
    if len(esc):
        y = np.interp(esc["t_s"], g["t_s"], g["z_tend"])
        ax.plot(m(esc["t_s"]), y, "v", ms=4.5, mfc="white", mec="k", mew=.8, zorder=4)
    lo, hi = np.nanpercentile(g["z_tend"], [1, 99]); pad = 0.6 * (hi - lo) + 0.2
    ax.set_ylim(lo - pad, hi + pad)
    ax.set_xlim(0, None)
    ax.set_ylabel(r"Impedancia ($\Omega$)")
    ax.yaxis.set_major_formatter(coma)


def fig_preprocesamiento(sal, ses, ev, g, esc, destino,
                         ejemplos=("P-004 s9", "P-005 s2", "P-008 s4", "P-003 s7")):
    ej = [e for e in ejemplos if e in set(ses["etiqueta"])]
    if not ej:
        print("  02: no están las sesiones de ejemplo"); return
    fig, axes = plt.subplots(len(ej), 1, figsize=(ANCHO_TEXTO_IN, 1.95 * len(ej) + .5))
    axes = np.atleast_1d(axes)
    for k, (ax, e) in enumerate(zip(axes, ej)):
        r = ses[ses["etiqueta"] == e].iloc[0]
        sid = r["session_id"]
        serie = pd.read_csv(sal / "series" / f"{sid}.csv.gz")
        panel_sesion(ax, r, serie, g[g["session_id"] == sid], ev[ev["session_id"] == sid],
                     esc[esc["session_id"] == sid])
        ax.set_title(f"({chr(97 + k)}) {e}", loc="left")
    axes[-1].set_xlabel("Tiempo desde el inicio (min)")
    leyenda = [
        Line2D([], [], color=COLORES["cruda"], lw=1, label="Señal registrada"),
        Line2D([], [], color=COLORES["artefacto"], marker=".", ls="", ms=6, label="Artefacto excluido"),
        Line2D([], [], color=COLORES["tendencia"], lw=1.2, label="Tendencia de 60 s"),
        Line2D([], [], marker="v", ls="", ms=6, mfc="white", mec="k", label="Escalón"),
        Patch(color=COLORES["basal"], alpha=.35, label="Ventana basal"),
        Patch(color=COLORES["final"], alpha=.35, label="Ventana final"),
        Line2D([], [], color=COLORES["toma"], lw=1, label="Toma de líquido"),
        Line2D([], [], color=COLORES["marca"], lw=1, ls="--", label="Marca de reacomodo"),
        Line2D([], [], color=COLORES["deseo"], lw=1, ls=":", label="Deseo miccional"),
    ]
    fig.tight_layout(h_pad=.8)
    fig.legend(handles=leyenda, loc="lower center", ncol=3, bbox_to_anchor=(.5, -.07),
               columnspacing=1.5, handlelength=2)
    guardar(fig, destino, "02_ejemplos_preproceso")


# ── Figura 03 · curvas de llenado por participante ─────────────────────────
def fig_curvas_sujeto(ses, g, destino, y_lim=(-8.5, 2)):
    ll = g[(g["apta"] == "si") & g["en_llenado"]].copy()
    ll["sesion"] = ll["session_id"].map(ses.set_index("session_id")["etiqueta"])
    pers = sorted(ll["paciente"].unique())
    ncol = 3; nfil = int(np.ceil(len(pers) / ncol))
    fig, axes = plt.subplots(nfil, ncol, figsize=(ANCHO_TEXTO_IN, 2.0 * nfil + .3),
                             sharex=True, sharey=True)
    for ax, p in zip(axes.flat, pers):
        d = ll[ll["paciente"] == p]
        nro = ses.set_index("session_id")["nro_sesion"]
        orden = sorted(d["session_id"].unique(), key=lambda x: (pd.isna(nro.get(x)), nro.get(x)))
        for k, sid in enumerate(orden):
            s = d[d["session_id"] == sid]
            ax.plot(s["t_rel_min"], s["dz_pct"], lw=.9, color=plt.cm.tab10(k % 10),
                    label=s["sesion"].iloc[0].replace(p, "").strip())
            fuera = s["dz_pct"].min()
            if fuera < y_lim[0]:
                valor = f"{fuera:.1f}".replace(".", ",").replace("-", "−")
                ax.annotate(f"{s['sesion'].iloc[0].replace(p, '').strip()}: mínimo {valor} %",
                            xy=(s.loc[s["dz_pct"].idxmin(), "t_rel_min"], y_lim[0]),
                            xytext=(48, y_lim[0] + 3.2), fontsize=7,
                            arrowprops=dict(arrowstyle="->", lw=.6))
        ax.axhline(0, color="k", lw=.5)
        ax.set_title(f"{p} ({len(orden)} sesiones)")
        ax.legend(loc="lower left", fontsize=6.5, ncol=2, handlelength=1.2, columnspacing=.8,
                  labelspacing=.25, borderaxespad=.2)
    for ax in axes.flat[len(pers):]:
        ax.axis("off")
    axes.flat[0].set_ylim(*y_lim)
    for ax in axes.flat:
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
    for ax in axes[:, 0]:
        ax.set_ylabel(r"$\Delta Z$ (%)")
    fig.supxlabel("Tiempo desde el basal (min)", fontsize=9)
    fig.tight_layout(h_pad=.6, w_pad=.4)
    guardar(fig, destino, "03_curvas_por_sujeto")


# ── Figura 04 · curva típica de llenado ─────────────────────────────────────
def fig_curva_tipica(g, destino):
    ll = g[(g["apta"] == "si") & g["en_llenado"]].dropna(subset=["dz_pct"])
    TN, TM = np.linspace(0, 1, 51), np.arange(0, 91, 1.0)
    YN, YM = [], []
    for sid, s in ll.groupby("session_id"):
        if len(s) < 10:
            continue
        YN.append(np.interp(TN, s["t_norm"], s["dz_pct"], left=np.nan, right=np.nan))
        YM.append(np.interp(TM, s["t_rel_min"], s["dz_pct"], left=np.nan, right=np.nan))
    YN, YM = np.array(YN), np.array(YM)

    fig, axes = plt.subplots(1, 2, figsize=(ANCHO_TEXTO_IN, 2.6))
    for k, (ax, X, Y, xl) in enumerate([
            (axes[0], TN, YN, "Tiempo normalizado"),
            (axes[1], TM, YM, "Tiempo desde el basal (min)")]):
        for y in Y:
            ax.plot(X, y, color="0.82", lw=.5)
        n = np.sum(np.isfinite(Y), 0)
        med = np.where(n >= 5, np.nanmedian(Y, 0), np.nan)
        q1, q3 = [np.where(n >= 5, q, np.nan) for q in np.nanpercentile(Y, [25, 75], 0)]
        ax.fill_between(X, q1, q3, color="tab:blue", alpha=.25, lw=0)
        ax.plot(X, med, color="tab:blue", lw=1.6)
        ax.axhline(0, color="k", lw=.5)
        ax.set_xlabel(xl); ax.set_ylabel(r"$\Delta Z$ (%)"); ax.set_ylim(-8, 3)
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
        ax.set_title(f"({chr(97 + k)})", loc="left")
    ax2 = axes[1].twinx()
    nm = np.sum(np.isfinite(YM), 0); desde = np.argmax(nm > 0)
    ax2.plot(TM[desde:], nm[desde:], color="0.35", lw=.8, ls="--", drawstyle="steps-post")
    ax2.set_ylabel("Sesiones que continúan", color="0.35"); ax2.grid(False)
    ax2.spines["right"].set_visible(True); ax2.set_ylim(0, None)
    fig.tight_layout(w_pad=1)
    leyenda = [Line2D([], [], color="0.82", lw=1, label="Sesión individual"),
               Line2D([], [], color="tab:blue", lw=1.6, label="Mediana"),
               Patch(color="tab:blue", alpha=.25, label="Rango intercuartílico"),
               Line2D([], [], color="0.35", lw=.8, ls="--", label="Sesiones que continúan midiendo")]
    fig.legend(handles=leyenda, loc="lower center", ncol=4, bbox_to_anchor=(.5, -.1),
               columnspacing=1.2, handlelength=1.8)
    guardar(fig, destino, "04_curva_tipica")
    print(f"    {len(YN)} sesiones en la curva típica")


# ── Figura 06 · respuesta a las tomas de líquido ───────────────────────────
def fig_respuesta_tomas(ses, ev, g, destino, semilla=2026, n_azar=30, n_boot=1000):
    """Mismo cálculo que la celda 3.5 del notebook (promedio por sesión, después
    entre sesiones, IC por bootstrap de sesiones), con semilla propia: los valores
    que imprime son los de esta figura."""
    rng = np.random.default_rng(semilla)
    vent = np.arange(-5, 30 + 1e-9, 0.5)
    apt = ses[ses["apta"] == "si"]
    ga = g[g["apta"] == "si"]

    def curva(gs, te, tfin):
        tt = te + vent
        y = np.interp(tt, gs["t_min"].to_numpy(), gs["dz_pct"].to_numpy(), left=np.nan, right=np.nan)
        y[tt > tfin] = np.nan
        return y - np.nanmedian(y[(vent >= -2) & (vent <= 0)])

    real, azar, n_tomas, vols = [], [], 0, []
    for _, r in apt.iterrows():
        sid = r["session_id"]
        w = ev[(ev["session_id"] == sid) & (ev["kind"] == "water")]
        w = w[(w["elapsed_time"] >= r["t_basal_s"]) & (w["elapsed_time"] < r["t_fin_s"] - 120)]
        if not len(w):
            continue
        gs = ga[ga["session_id"] == sid].dropna(subset=["dz_pct"])
        t0 = (gs["t_s"] - 60 * gs["t_min"]).iloc[0]
        tfin = (r["t_fin_s"] - t0) / 60
        real.append(np.nanmean([curva(gs, (x - t0) / 60, tfin) for x in w["elapsed_time"]], 0))
        xs = rng.uniform(r["t_basal_s"], r["t_fin_s"] - 300, n_azar)
        azar.append(np.nanmean([curva(gs, (x - t0) / 60, tfin) for x in xs], 0))
        n_tomas += len(w); vols += list(pd.to_numeric(w["amount_ml"], errors="coerce").dropna())
    R, A = np.array(real), np.array(azar)

    def boot(Y):
        idx = rng.integers(0, len(Y), (n_boot, len(Y)))
        return np.nanpercentile(np.array([np.nanmean(Y[i], 0) for i in idx]), [2.5, 97.5], 0)

    fig, axes = plt.subplots(1, 2, figsize=(ANCHO_TEXTO_IN, 2.6))
    for Y, c in [(R, "tab:blue"), (A, "0.45")]:
        lo, hi = boot(Y)
        axes[0].fill_between(vent, lo, hi, color=c, alpha=.2, lw=0)
        axes[0].plot(vent, np.nanmean(Y, 0), color=c, lw=1.4)
    dif = R - A
    lo, hi = boot(dif)
    axes[1].fill_between(vent, lo, hi, color="tab:red", alpha=.2, lw=0)
    axes[1].plot(vent, np.nanmean(dif, 0), color="tab:red", lw=1.4)
    for k, ax in enumerate(axes):
        ax.axvline(0, color="k", lw=.5); ax.axhline(0, color="k", lw=.5)
        ax.set_xlabel("Tiempo desde la toma (min)")
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
        ax.set_title(f"({chr(97 + k)})", loc="left")
    axes[0].set_ylabel(r"$\Delta Z$ (%)")
    axes[1].set_ylabel("Diferencia toma $-$ azar (%)")
    fig.tight_layout(w_pad=1.2)
    leyenda = [Line2D([], [], color="tab:blue", lw=1.4, label="Después de una toma"),
               Line2D([], [], color="0.45", lw=1.4, label="Instante al azar"),
               Line2D([], [], color="tab:red", lw=1.4, label="Diferencia"),
               Patch(color="0.6", alpha=.35, label="IC 95 % (bootstrap por sesión)")]
    fig.legend(handles=leyenda, loc="lower center", ncol=4, bbox_to_anchor=(.5, -.1),
               columnspacing=1.2, handlelength=1.8)
    guardar(fig, destino, "06_respuesta_tomas")
    m = (vent >= 5) & (vent <= 30)
    media = np.nanmean(dif, 0)
    print(f"    {n_tomas} tomas en {len(R)} sesiones, {min(vols):.0f} a {max(vols):.0f} mL")
    print(f"    diferencia media entre +5 y +30 min: {media[m].min():+.3f} a {media[m].max():+.3f} %")
    print(f"    IC que excluye el cero entre +5 y +30 min: {int(((lo[m] > 0) | (hi[m] < 0)).sum())} de {int(m.sum())} puntos")
    for t in (5, 12, 20, 30):
        i = np.argmin(np.abs(vent - t))
        print(f"    +{t} min: {media[i]:+.3f} % (IC {lo[i]:+.3f} a {hi[i]:+.3f})")


# ── Figura 07 · marcas de reacomodo frente a la caída total ────────────────
def fig_marcas(ses, ev, g, destino, semilla=2026):
    """Mismo Δ que la celda 3.6 del notebook: mediana de ΔZ en [+1, +3] min menos
    mediana en [−3, −1] min alrededor de cada marca dentro del llenado."""
    apt = ses[ses["apta"] == "si"]
    ga = g[g["apta"] == "si"]

    def delta(gs, te):
        t, y = gs["t_min"].to_numpy(), gs["dz_pct"].to_numpy()
        a, b = (t >= te - 3) & (t <= te - 1), (t >= te + 1) & (t <= te + 3)
        return np.nanmedian(y[b]) - np.nanmedian(y[a]) if a.any() and b.any() else np.nan

    mk = []
    for _, r in apt.iterrows():
        gs = ga[ga["session_id"] == r["session_id"]].dropna(subset=["dz_pct"])
        t0 = (gs["t_s"] - 60 * gs["t_min"]).iloc[0]
        for x in ev.loc[(ev["session_id"] == r["session_id"]) & (ev["kind"] == "mark"), "elapsed_time"]:
            if r["t_basal_s"] <= x <= r["t_fin_s"]:
                mk.append(delta(gs, (x - t0) / 60))
    mk = np.array([v for v in mk if np.isfinite(v)])
    grupos = [mk, np.abs(mk), apt["caida_pct"].dropna().to_numpy()]
    nombres = ["$\\Delta Z$ en las\nmarcas", "$|\\Delta Z|$ en las\nmarcas", "Caída total\nde la sesión"]

    rng = np.random.default_rng(semilla)
    fig, ax = plt.subplots(figsize=(ANCHO_TEXTO_IN * .72, 2.6))
    ax.boxplot(grupos, widths=.45, showfliers=False, medianprops=dict(color="tab:blue", lw=1.4),
               boxprops=dict(lw=.8), whiskerprops=dict(lw=.8), capprops=dict(lw=.8))
    for k, v in enumerate(grupos, 1):
        ax.plot(k + rng.uniform(-.12, .12, len(v)), v, "o", ms=3, mfc="0.35", mec="none", alpha=.7)
    ax.axhline(0, color="k", lw=.5)
    ax.set_xticks([1, 2, 3]); ax.set_xticklabels(nombres)
    ax.set_ylabel("Variación de la impedancia (%)")
    ax.yaxis.set_major_formatter(coma)
    ax.grid(axis="x", visible=False)
    fig.tight_layout()
    guardar(fig, destino, "07_marcas")
    q1, q3 = np.percentile(np.abs(mk), [25, 75])
    print(f"    {len(mk)} marcas: |dZ| mediano {np.median(np.abs(mk)):.3f} % (RIC {q1:.3f} a {q3:.3f}),"
          f" {int((np.abs(mk) > .5).sum())} superan 0,5 %; caida mediana {np.median(grupos[2]):.2f} %")


# ── Figuras 08 a 10 · desenlaces por participante y covariables ────────────
COVARIABLES = {"duracion_llenado_min": "Duración del llenado", "agua_eventos_ml": "Agua total",
               "agua_ml_h": "Tasa de ingesta", "n_tomas": "Número de tomas",
               "t_primera_toma_min": "Primera toma", "hora_inicio_h": "Hora de inicio",
               "z0_ohm": "Impedancia basal", "ruido_pct": "Ruido", "asent_A_pct": "Asentamiento A",
               "temp_amb_c": "Temperatura", "humedad_pct": "Humedad", "imc": "IMC",
               "altura_m": "Altura", "peso_kg": "Peso", "edad": "Edad"}


def colores_participantes(pers):
    return {p: plt.cm.tab10(i % 10) for i, p in enumerate(sorted(pers))}


def fig_desenlaces_participante(sal, destino, semilla=2026):
    f = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    pers = sorted(f["paciente"].unique()); col = colores_participantes(pers)
    rng = np.random.default_rng(semilla)
    paneles = [("caida_pct", "Caída a las ganas (%)"), ("pendiente_pct_h", "Pendiente del llenado (%/h)"),
               ("duracion_llenado_min", "Duración del llenado (min)")]
    fig, axes = plt.subplots(1, 3, figsize=(ANCHO_TEXTO_IN, 2.7))
    for k, (ax, (var, et)) in enumerate(zip(axes, paneles)):
        for i, p in enumerate(pers):
            v = f.loc[f["paciente"] == p, var].dropna().to_numpy()
            ax.plot(i + rng.uniform(-.15, .15, len(v)), v, "o", ms=3.5, color=col[p], alpha=.85, mec="none")
            if len(v):
                ax.plot([i - .3, i + .3], [np.median(v)] * 2, color="k", lw=1.2)
            if k == 0:
                ax.annotate(str(len(v)), (i, 1.0), xycoords=("data", "axes fraction"), ha="center",
                            va="bottom", fontsize=7, color="0.35")
        if var != "duracion_llenado_min":
            ax.axhline(0, color="k", lw=.5)
        ax.set_xticks(range(len(pers))); ax.set_xticklabels([p.replace("P-0", "") for p in pers], fontsize=7.5)
        ax.set_xlabel("Participante (P-0..)", fontsize=8)
        ax.set_ylabel(et, fontsize=8.5); ax.yaxis.set_major_formatter(coma)
        ax.set_title(f"({chr(97 + k)})", loc="left", pad=12 if k == 0 else 6)
        ax.grid(axis="x", visible=False)
    fig.tight_layout(w_pad=1.0)
    guardar(fig, destino, "08_targets_por_sujeto")


def fig_correlaciones(sal, destino, min_pares=10):
    from scipy import stats
    f = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    ys = [("caida_pct", "Caída"), ("pendiente_pct_h", "Pendiente")]
    xs = [c for c in COVARIABLES if c in f]
    rho = np.full((len(ys), len(xs)), np.nan); nn = np.zeros_like(rho, dtype=int)
    for i, (y, _) in enumerate(ys):
        for j, x in enumerate(xs):
            d = f[[y, x]].dropna()
            nn[i, j] = len(d)
            if len(d) >= min_pares and d[x].nunique() > 2:
                rho[i, j] = stats.spearmanr(d[y], d[x])[0]
    fig, ax = plt.subplots(figsize=(ANCHO_TEXTO_IN, 2.5))
    im = ax.imshow(rho, cmap="RdBu_r", vmin=-1, vmax=1, aspect="auto")
    for i in range(rho.shape[0]):
        for j in range(rho.shape[1]):
            if np.isfinite(rho[i, j]):
                ax.text(j, i - .12, f"{rho[i, j]:.2f}".replace(".", ",").replace("-", "−"), ha="center",
                        va="center", fontsize=7, color="w" if abs(rho[i, j]) > .6 else "k")
                ax.text(j, i + .22, f"n={nn[i, j]}", ha="center", va="center", fontsize=5.5, color="0.3")
    ax.set_xticks(range(len(xs))); ax.set_xticklabels([COVARIABLES[x] for x in xs], rotation=50, ha="right", fontsize=7.5)
    ax.set_yticks(range(len(ys))); ax.set_yticklabels([e for _, e in ys])
    ax.grid(False)
    for s in ax.spines.values():
        s.set_visible(False)
    cb = fig.colorbar(im, ax=ax, fraction=.025, pad=.01); cb.set_label(r"$\rho$ de Spearman", fontsize=8)
    cb.ax.yaxis.set_major_formatter(coma); cb.ax.tick_params(labelsize=7)
    fig.tight_layout()
    guardar(fig, destino, "09_correlaciones_sesion")


def fig_dispersion(sal, destino):
    from scipy import stats
    f = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    pers = sorted(f["paciente"].unique()); col = colores_participantes(pers)
    filas = [("caida_pct", "Caída (%)", [("duracion_llenado_min", "Duración del llenado (min)"),
                                         ("n_tomas", "Número de tomas"),
                                         ("agua_eventos_ml", "Agua total (mL)"),
                                         ("humedad_pct", "Humedad ambiente (%)")]),
             ("pendiente_pct_h", "Pendiente (%/h)", [("agua_ml_h", "Tasa de ingesta (mL/h)"),
                                                     ("temp_amb_c", "Temperatura (°C)"),
                                                     ("hora_inicio_h", "Hora de inicio (h)"),
                                                     ("z0_ohm", r"Impedancia basal ($\Omega$)")])]
    fig, axes = plt.subplots(2, 4, figsize=(ANCHO_TEXTO_IN, 4.2))
    for fi, (y, ye, xs) in enumerate(filas):
        for j, (x, xe) in enumerate(xs):
            ax = axes[fi, j]; d = f[[y, x, "paciente"]].dropna()
            ax.scatter(d[x], d[y], s=9, c=[col[p] for p in d["paciente"]], edgecolors="none", alpha=.85)
            if len(d) > 2:
                b = np.polyfit(d[x], d[y], 1); xx = np.linspace(d[x].min(), d[x].max(), 2)
                ax.plot(xx, np.polyval(b, xx), color="k", lw=.8)
                r = stats.spearmanr(d[x], d[y])[0]
                ax.set_title(f"$\\rho$ = {r:.2f} (n = {len(d)})".replace(".", ",").replace("-", "−"), fontsize=7.5)
            ax.set_xlabel(xe, fontsize=7.5); ax.tick_params(labelsize=7)
            ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
            if j == 0:
                ax.set_ylabel(ye, fontsize=8.5)
    fig.tight_layout(h_pad=.8, w_pad=.5)
    leyenda = [Line2D([], [], marker="o", ls="", ms=4, color=col[p], label=p) for p in pers]
    fig.legend(handles=leyenda, loc="lower center", ncol=9, bbox_to_anchor=(.5, -.06), fontsize=7,
               columnspacing=.8, handletextpad=.2)
    guardar(fig, destino, "10_dispersion")


# ── Figuras 11 y 12 · modelo de rezago hídrico ─────────────────────────────
def datos_rezago(sal, ses, ev, g):
    """Medianas de 1 min del llenado en las sesiones con tomas, como la celda 6.4."""
    from scipy import stats
    f = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    con_agua = set(f.loc[f["agua_eventos_ml"].notna(), "session_id"])
    dd = g[(g["apta"] == "si") & g["en_llenado"] & g["session_id"].isin(con_agua)].dropna(subset=["dz_pct"])
    dd = (dd.assign(minuto=np.floor(dd["t_rel_min"]).astype(int))
            .groupby(["session_id", "minuto"], as_index=False)
            .agg(t_rel=("t_rel_min", "mean"), t_s=("t_s", "mean"), y=("dz_pct", "median")))
    w = ev[ev["kind"] == "water"].copy(); w["amount_ml"] = pd.to_numeric(w["amount_ml"], errors="coerce")
    tomas = {sid: (s["elapsed_time"].to_numpy(float), s["amount_ml"].fillna(0).to_numpy(float))
             for sid, s in w.groupby("session_id")}

    def W(sid, t_s, L):
        tk, mk = tomas.get(sid, (np.array([]), np.array([])))
        if not len(tk):
            return np.zeros(len(t_s))
        dt = (t_s[:, None] - tk[None, :]) / 60
        k = (dt >= 0).astype(float) if L == 0 else stats.gamma.cdf(np.clip(dt, 0, None), a=3, scale=L / 3)
        return (k @ mk) / 1000
    return dd, tomas, W


def ajuste(dd, w, modelo):
    u, inv = np.unique(dd["session_id"].to_numpy(), return_inverse=True)
    fe = np.zeros((len(dd), len(u))); fe[np.arange(len(dd)), inv] = 1
    t = dd["t_rel"].to_numpy() / 60; y = dd["y"].to_numpy()
    cols = [fe]
    if modelo in ("a", "c"): cols.append(fe * t[:, None])
    if modelo == "d": cols.append(t[:, None])
    if modelo in ("a", "b", "d"): cols.append(w[:, None])
    X = np.hstack(cols); b = np.linalg.lstsq(X, y, rcond=None)[0]; aj = X @ b
    ym = pd.Series(y).groupby(inv).transform("mean").to_numpy()
    return aj, 1 - np.sum((y - aj) ** 2) / np.sum((y - ym) ** 2)


def fig_rezago(sal, ses, ev, g, destino):
    rez = pd.read_csv(sal / "pipeline" / "modelo_rezago_agua.csv")
    dd, _, _ = datos_rezago(sal, ses, ev, g)
    r2_c = ajuste(dd, None, "c")[1]
    estilo = {"a": ("tab:blue", "(a) Deriva propia y agua"), "b": ("tab:orange", "(b) Solo agua"),
              "d": ("tab:green", "(d) Deriva común y agua")}
    fig, axes = plt.subplots(1, 2, figsize=(ANCHO_TEXTO_IN, 2.7))
    for mo, (c, et) in estilo.items():
        axes[0].plot(rez["L_min"], rez[f"beta_{mo}"], "o-", ms=3, lw=1.1, color=c)
        axes[1].plot(rez["L_min"], rez[f"R2w_{mo}"], "o-", ms=3, lw=1.1, color=c)
    axes[1].axhline(r2_c, color="k", ls="--", lw=.9)
    axes[0].axhline(0, color="k", lw=.5)
    axes[0].set_ylabel(r"Coeficiente del agua ($\Delta Z$ % por litro)", fontsize=8)
    axes[1].set_ylabel("$R^2$ dentro de la sesión")
    for k, ax in enumerate(axes):
        ax.set_xlabel("Retardo medio $L$ (min)")
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
        ax.set_title(f"({chr(97 + k)})", loc="left")
    fig.tight_layout(w_pad=1.2)
    leyenda = [Line2D([], [], color=c, marker="o", ms=3, lw=1.1, label=et) for c, et in estilo.values()]
    leyenda.append(Line2D([], [], color="k", ls="--", lw=.9, label="(c) Solo deriva propia"))
    fig.legend(handles=leyenda, loc="lower center", ncol=4, bbox_to_anchor=(.5, -.1), fontsize=7.5,
               columnspacing=1.0, handlelength=1.8)
    guardar(fig, destino, "11_rezago_agua")
    print(f"    R2 (c) = {r2_c:.3f}; mejor L de (b) = {int(rez.loc[rez['R2w_b'].idxmax(), 'L_min'])} min")


def fig_rezago_ajustes(sal, ses, ev, g, destino, n=8):
    rez = pd.read_csv(sal / "pipeline" / "modelo_rezago_agua.csv")
    Lb = int(rez.loc[rez["R2w_b"].idxmax(), "L_min"])
    dd, tomas, W = datos_rezago(sal, ses, ev, g)
    w = np.zeros(len(dd))
    for sid, ix in dd.groupby("session_id").indices.items():
        w[ix] = W(sid, dd["t_s"].to_numpy()[ix], Lb)
    dd["aj_b"] = ajuste(dd, w, "b")[0]
    dd["aj_c"] = ajuste(dd, None, "c")[0]
    sx = ses.set_index("session_id")
    muestra = dd.groupby("session_id")["minuto"].max().sort_values(ascending=False).index[:n]
    fig, axes = plt.subplots(2, 4, figsize=(ANCHO_TEXTO_IN, 3.9))
    for ax, sid in zip(axes.flat, muestra):
        s = dd[dd["session_id"] == sid]
        for x in tomas.get(sid, ([], []))[0]:
            tr = (x - sx.loc[sid, "t_basal_s"]) / 60
            if s["t_rel"].min() - 1 <= tr <= s["t_rel"].max():
                ax.axvline(tr, color="tab:blue", lw=.6, alpha=.6)
        ax.plot(s["t_rel"], s["y"], color="k", lw=.8)
        ax.plot(s["t_rel"], s["aj_b"], color="tab:orange", lw=1.2)
        ax.plot(s["t_rel"], s["aj_c"], color="0.45", lw=.9, ls="--")
        nro = sx.loc[sid, "nro_sesion"]
        ax.set_title(f"{sx.loc[sid, 'paciente']} " + (f"s{int(nro)}" if pd.notna(nro) else "s/n"), fontsize=8)
        ax.tick_params(labelsize=7)
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
    for ax in axes[:, 0]:
        ax.set_ylabel(r"$\Delta Z$ (%)", fontsize=8.5)
    fig.supxlabel("Tiempo desde el basal (min)", fontsize=9)
    fig.tight_layout(h_pad=.6, w_pad=.4)
    leyenda = [Line2D([], [], color="k", lw=.8, label="Observado"),
               Line2D([], [], color="tab:orange", lw=1.2, label=f"(b) Solo agua, $L$ = {Lb} min"),
               Line2D([], [], color="0.45", lw=.9, ls="--", label="(c) Deriva lineal"),
               Line2D([], [], color="tab:blue", lw=.8, alpha=.6, label="Toma de líquido")]
    fig.legend(handles=leyenda, loc="lower center", ncol=4, bbox_to_anchor=(.5, -.06), fontsize=7.5,
               columnspacing=1.0, handlelength=1.8)
    guardar(fig, destino, "12_rezago_ajustes")


# ── Figuras 13 a 15 · diagnóstico de M2 y modelos por persona ──────────────
def fig_diagnostico_m2(sal, destino):
    from scipy import stats
    f = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    d = f[["paciente", "caida_pct", "duracion_llenado_min", "agua_100ml_h"]].dropna()
    X = np.column_stack([np.ones(len(d)), d["duracion_llenado_min"], d["agua_100ml_h"]])
    b = np.linalg.lstsq(X, d["caida_pct"], rcond=None)[0]
    aj = X @ b; res = d["caida_pct"].to_numpy() - aj
    r2 = 1 - np.sum(res ** 2) / np.sum((d["caida_pct"] - d["caida_pct"].mean()) ** 2)
    col = colores_participantes(f["paciente"].unique()); c = [col[p] for p in d["paciente"]]
    fig, axes = plt.subplots(1, 3, figsize=(ANCHO_TEXTO_IN, 2.5))
    axes[0].scatter(aj, res, s=10, c=c, edgecolors="none"); axes[0].axhline(0, color="k", lw=.5)
    axes[0].set_xlabel("Valor ajustado (%)"); axes[0].set_ylabel("Residuo (%)")
    (osm, osr), (pend, ord_, _) = stats.probplot(res)
    axes[1].scatter(osm, osr, s=10, color="0.35", edgecolors="none")
    axes[1].plot(osm, pend * np.asarray(osm) + ord_, color="tab:red", lw=.9)
    axes[1].set_xlabel("Cuantil teórico normal"); axes[1].set_ylabel("Residuo ordenado (%)")
    axes[2].scatter(aj, d["caida_pct"], s=10, c=c, edgecolors="none")
    lim = [min(aj.min(), d["caida_pct"].min()) - .3, max(aj.max(), d["caida_pct"].max()) + .3]
    axes[2].plot(lim, lim, "k--", lw=.7)
    axes[2].set_xlabel("Valor ajustado (%)"); axes[2].set_ylabel("Caída observada (%)")
    for k, ax in enumerate(axes):
        ax.set_title(f"({chr(97 + k)})", loc="left"); ax.tick_params(labelsize=7.5)
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
    fig.tight_layout(w_pad=.8)
    pers = sorted(d["paciente"].unique())
    fig.legend(handles=[Line2D([], [], marker="o", ls="", ms=4, color=col[p], label=p) for p in pers],
               loc="lower center", ncol=len(pers), bbox_to_anchor=(.5, -.1), fontsize=7,
               columnspacing=.8, handletextpad=.2)
    guardar(fig, destino, "13_diagnostico_M2")
    print(f"    M2: n = {len(d)}, R2 = {r2:.3f}")


def fig_persona_ganas(sal, ses, g, destino, personas=("P-003", "P-004")):
    f = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    nro = ses.set_index("session_id")["nro_sesion"]
    ll = g[(g["apta"] == "si") & g["en_llenado"]].dropna(subset=["dz_pct"])
    fig, axes = plt.subplots(1, len(personas), figsize=(ANCHO_TEXTO_IN, 2.9), sharey=True)
    for k, (ax, p) in enumerate(zip(axes, personas)):
        fp = f[f["paciente"] == p]
        orden = sorted(fp["session_id"], key=lambda x: (pd.isna(nro.get(x)), nro.get(x)))
        cm = plt.cm.viridis(np.linspace(0, .9, len(orden)))
        for c, sid in zip(cm, orden):
            s = ll[ll["session_id"] == sid]
            et = f"s{int(nro[sid])}" if pd.notna(nro.get(sid)) else "s/n"
            ax.plot(s["t_rel_min"], s["dz_pct"], color=c, lw=.9, label=et)
            ax.plot(s["t_rel_min"].iloc[-1], s["dz_pct"].iloc[-1], "o", ms=5, color=c, mec="k", mew=.5)
        ax.axhline(-fp["caida_pct"].mean(), color="k", ls="--", lw=.8)
        ax.axvline(fp["duracion_llenado_min"].mean(), color="k", ls=":", lw=.8)
        ax.axhline(0, color="0.5", lw=.5)
        ax.set_title(f"({chr(97 + k)}) {p}, {len(orden)} sesiones", loc="left")
        ax.set_xlabel("Tiempo desde el basal (min)")
        ax.legend(loc="lower left", fontsize=6.5, ncol=2, handlelength=1.2, columnspacing=.8, labelspacing=.25)
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
    axes[0].set_ylabel(r"$\Delta Z$ (%)")
    fig.tight_layout(w_pad=.8)
    leyenda = [Line2D([], [], marker="o", ls="", ms=5, mfc="0.7", mec="k", mew=.5, label="Deseo miccional"),
               Line2D([], [], color="k", ls="--", lw=.8, label="Caída media"),
               Line2D([], [], color="k", ls=":", lw=.8, label="Duración media")]
    fig.legend(handles=leyenda, loc="lower center", ncol=3, bbox_to_anchor=(.5, -.08), fontsize=7.5)
    guardar(fig, destino, "14_persona_ganas")


def fig_persona_reloj_caida(sal, destino, variante="compartido + intercepto propio"):
    l = pd.read_csv(sal / "pipeline" / "persona_prediccion_en_linea.csv")
    l = l[(l["variante"] == variante) & l["modelo"].isin(["reloj", "t + caída"])]
    t = l.pivot_table(index=["persona", "etiqueta"], columns="modelo", values="MAE_min")
    pers = t.index.get_level_values(0).unique()
    orden = sorted(pers, key=lambda p: -len(t.loc[p]))
    fig, axes = plt.subplots(1, len(orden), figsize=(ANCHO_TEXTO_IN, 2.6), sharey=True)
    for ax, p in zip(axes, orden):
        d = t.loc[p]
        for _, r in d.iterrows():
            mejora = r["t + caída"] < r["reloj"]
            ax.plot([0, 1], [r["reloj"], r["t + caída"]], "-o", ms=2.5, lw=.9,
                    color="tab:green" if mejora else "tab:red")
        ax.set_xticks([0, 1]); ax.set_xticklabels(["Reloj", "Con\ncaída"], fontsize=7)
        ax.set_xlim(-.35, 1.35); ax.set_title(f"{p}\n({len(d)} ses.)", fontsize=7.5)
        ax.grid(axis="x", visible=False); ax.tick_params(labelsize=7)
    axes[0].set_ylabel("Error absoluto medio (min)", fontsize=8.5)
    axes[0].yaxis.set_major_formatter(coma)
    fig.tight_layout(w_pad=.3)
    fig.legend(handles=[Line2D([], [], color="tab:green", lw=1, label="El error disminuye con la caída"),
                        Line2D([], [], color="tab:red", lw=1, label="El error aumenta con la caída")],
               loc="lower center", ncol=2, bbox_to_anchor=(.5, -.08), fontsize=7.5)
    guardar(fig, destino, "15_persona_reloj_vs_caida")


# ── Figura 01 · disponibilidad de covariables ──────────────────────────────
def fig_faltantes(ses, destino):
    from matplotlib.colors import ListedColormap
    covs = {"agua_eventos_ml": "Agua ingerida", "sexo": "Sexo", "edad": "Edad", "altura_m": "Altura",
            "peso_kg": "Peso", "imc": "IMC", "circ_iliaca_cm": "Circunferencia ilíaca",
            "temp_amb_c": "Temperatura ambiente", "humedad_pct": "Humedad ambiente",
            "ingesta_24h_txt": "Ingesta previa"}
    apt = ses[ses["apta"] == "si"].copy()
    apt["orden"] = apt["nro_sesion"].fillna(999)
    apt = apt.sort_values(["paciente", "orden"])
    M = apt[list(covs)].notna().astype(int).to_numpy()
    fig, ax = plt.subplots(figsize=(ANCHO_TEXTO_IN * .8, .16 * len(apt) + 1.6))
    ax.imshow(M, aspect="auto", cmap=ListedColormap(["#e8e8e8", "#2c7a4b"]), vmin=0, vmax=1,
              interpolation="nearest")
    ax.set_xticks(range(len(covs)))
    ax.set_xticklabels([f"{e} ({int(M[:, j].sum())})" for j, e in enumerate(covs.values())],
                       rotation=45, ha="right", fontsize=7.5)
    ax.set_yticks(range(len(apt))); ax.set_yticklabels(apt["etiqueta"], fontsize=6.5)
    ax.set_xticks(np.arange(-.5, len(covs)), minor=True); ax.set_yticks(np.arange(-.5, len(apt)), minor=True)
    ax.grid(which="minor", color="white", lw=.6); ax.grid(which="major", visible=False)
    ax.tick_params(which="minor", length=0)
    for s in ax.spines.values():
        s.set_visible(False)
    fig.legend(handles=[Patch(color="#2c7a4b", label="Dato registrado"), Patch(color="#e8e8e8", label="Sin dato")],
               loc="upper center", ncol=2, bbox_to_anchor=(.55, 1.02), fontsize=7.5)
    fig.tight_layout(rect=(0, 0, 1, .97))
    guardar(fig, destino, "01_faltantes")


# ── Figura 05 · asentamiento inicial ────────────────────────────────────────
def fig_asentamiento(sal, g, destino, t_max=25):
    feat = pd.read_csv(sal / "pipeline" / "features_sesion.csv")
    apt = g[(g["apta"] == "si") & (g["t_min"] <= t_max)]
    pers = sorted(apt["paciente"].dropna().unique())
    col = {p: plt.cm.tab10(i % 10) for i, p in enumerate(pers)}

    fig, axes = plt.subplots(1, 3, figsize=(ANCHO_TEXTO_IN, 2.5),
                             gridspec_kw={"width_ratios": [1.6, 1, 1]})
    ax = axes[0]
    for sid, s in apt.groupby("session_id"):
        ax.plot(s["t_min"], s["dz_pct"], color=col[s["paciente"].iloc[0]], lw=.7, alpha=.85)
    ax.axvline(10, color="k", ls="--", lw=.9)
    ax.axhline(0, color="k", lw=.5)
    ax.set_xlim(0, t_max); ax.set_ylim(-4, 7)
    ax.set_xlabel("Tiempo desde el inicio (min)")
    ax.set_ylabel(r"$\Delta Z$ respecto del basal (%)")
    ax.set_title("(a)", loc="left")

    bien = (feat["asent_r2_exp"] - feat["asent_r2_lin"] > 0.05) & feat["asent_tau_min"].notna()
    ax = axes[1]
    ax.hist(feat["asent_A_pct"].dropna(), bins=np.arange(-4, 16, 1.5), color="0.45", ec="white", lw=.5)
    ax.set_xlabel("Amplitud $A$ (%)"); ax.set_ylabel("Sesiones")
    ax.set_title("(b)", loc="left")
    ax = axes[2]
    ax.hist(feat.loc[bien, "asent_tau_min"], bins=np.arange(0, 9.1, 1), color="0.45", ec="white", lw=.5)
    ax.set_xlabel(r"Constante de tiempo $\tau$ (min)"); ax.set_ylabel("Sesiones")
    ax.set_title("(c)", loc="left")
    for ax in axes:
        ax.xaxis.set_major_formatter(coma); ax.yaxis.set_major_formatter(coma)
    for ax in axes[1:]:
        ax.yaxis.get_major_locator().set_params(integer=True)

    fig.tight_layout(w_pad=1.2)
    leyenda = [Line2D([], [], color=col[p], lw=1.2, label=p) for p in pers]
    leyenda.append(Line2D([], [], color="k", ls="--", lw=.9, label="Inicio del basal"))
    fig.legend(handles=leyenda, loc="lower center", ncol=5, bbox_to_anchor=(.5, -.14),
               columnspacing=1.2, handlelength=1.8)
    guardar(fig, destino, "05_asentamiento")
    print(f"    A en {feat['asent_A_pct'].notna().sum()} sesiones, tau en {int(bien.sum())} (ajuste exponencial bueno)")


# ── Valor para la tesis · ruido de corto plazo sobre las series SIN editar ──
def ruido_series_originales(base, ses):
    """El ruido que guarda etiquetar.py sale de la serie editada en la app (suavizada
    o con tramos interpolados), así que refleja la edición y no el equipo. Acá se
    recalcula igual (residuo respecto de la tendencia de 60 s, sin artefactos,
    σ = 1,4826·MAD) sobre la serie original, llevada a la escala común."""
    import sys
    sys.path.insert(0, str(base))
    import config as C
    import etiquetar as E
    apt = ses[ses["apta"] == "si"].copy()
    apt["fecha"] = pd.to_datetime(apt["fecha"], utc=True).dt.tz_convert("America/Argentina/Buenos_Aires")
    cal = pd.read_csv(C.DATOS / "calibraciones.csv").set_index("id")
    filas = []
    for _, r in apt.iterrows():
        med = E.cargar_mediciones(r["session_id"])
        if med is None:
            continue
        med, _ = E.reescalar(med, r, cal)
        med, _ = E.recalibrar_cargas(med, r, cal)
        t, z = med["elapsed_time"].to_numpy(float), med["impedance"].to_numpy(float)
        tend = E.tendencia_centrada(t, z, C.VENTANA_TENDENCIA_S)
        res = z - tend
        sig = E.sigma_robusta(res)
        umbral = max(C.ARTEFACTO_K_SIGMA * sig, C.ARTEFACTO_MIN_REL * abs(float(np.nanmedian(tend))))
        art = E.dilatar(t, np.abs(res) > umbral, C.ARTEFACTO_DILATAR_S)
        s = E.sigma_robusta(res[~art])
        filas.append((r["etiqueta"], s, 100 * s / float(np.nanmedian(tend))))
    d = pd.DataFrame(filas, columns=["sesion", "ruido_ohm", "ruido_pct"])
    print(f"  Ruido de corto plazo (series originales, {len(d)} sesiones): mediana "
          f"{d['ruido_ohm'].median():.3f} ohm ({d['ruido_pct'].median():.3f} %), máximo "
          f"{d['ruido_ohm'].max():.3f} ohm ({d['ruido_pct'].max():.2f} %, {d.loc[d['ruido_ohm'].idxmax(), 'sesion']})"
          .encode("ascii", "replace").decode())
    print(f"  Sesiones aptas editadas en la app: {int((apt['editada'] == 'si').sum())} de {len(apt)}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", type=Path, default=Path(__file__).resolve().parent)
    args = ap.parse_args()
    sal = args.base / "salidas"
    destino = sal / "figuras" / "tesis"
    plt.rcParams.update(ESTILO)
    ses, ev, g, esc = cargar(sal)
    print(f"Figuras en {destino}:")
    fig_faltantes(ses, destino)
    fig_preprocesamiento(sal, ses, ev, g, esc, destino)
    fig_curvas_sujeto(ses, g, destino)
    fig_curva_tipica(g, destino)
    fig_asentamiento(sal, g, destino)
    fig_respuesta_tomas(ses, ev, g, destino)
    fig_marcas(ses, ev, g, destino)
    fig_desenlaces_participante(sal, destino)
    fig_correlaciones(sal, destino)
    fig_dispersion(sal, destino)
    fig_rezago(sal, ses, ev, g, destino)
    fig_rezago_ajustes(sal, ses, ev, g, destino)
    fig_diagnostico_m2(sal, destino)
    fig_persona_ganas(sal, ses, g, destino)
    fig_persona_reloj_caida(sal, destino)
    ruido_series_originales(args.base, ses)


if __name__ == "__main__":
    main()
