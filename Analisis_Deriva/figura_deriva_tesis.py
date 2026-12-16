"""
Métricas y figura del ensayo de deriva con carga fija para el escrito.

Usa las mismas definiciones que el análisis de las sesiones (Analisis_EDA):
  - basal Z0 = mediana del minuto que empieza a los 10 min;
  - asentamiento = 100·(Z_primer_minuto − Z0)/Z_primer_minuto (positivo = desciende);
  - deriva D = pendiente Theil-Sen de las medianas de 30 s desde el basal, en % de la Z media por hora;
  - ruido de corto plazo σr = 1,4826·MAD de los residuos respecto de la mediana móvil centrada de 60 s;
  - excursión = mayor |ΔZ| entre medianas de 60 s separadas entre 10 y 67 min.

    python3 -B figura_deriva_tesis.py

Escribe ../Escrito PFC/figuras/deriva_carga_fija.pdf e imprime los valores.
"""
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter
from scipy.stats import theilslopes

AQUI = Path(__file__).resolve().parent
TXT = AQUI / "chidori_p_001_s1_2026-12-16.txt"
SALIDA = AQUI.parent / "Escrito PFC" / "figuras" / "deriva_carga_fija.pdf"
PEND_LLENADO = -2.93            # %/h, mediana de las 31 sesiones aptas (escrito, Sección 4.5)
PEND_RIC = (-5.36, -1.76)       # %/h, RIC


def leer(path):
    lineas = path.read_text(encoding="utf-8-sig").splitlines()
    i = next(k for k, l in enumerate(lineas) if l.strip().lower().startswith("tiempo_s"))
    filas = [l.split("\t") for l in lineas[i + 1:] if l.strip() and not l.startswith("===")]
    d = pd.DataFrame(filas).iloc[:, :2].astype(float)
    d.columns = ["t", "z"]
    return d.sort_values("t").reset_index(drop=True)


d = leer(TXT)
t, z = d.t.to_numpy(), d.z.to_numpy()
serie = pd.Series(z, index=pd.to_timedelta(t, unit="s"))


def mediana(a, b):
    m = (t >= a) & (t < b)
    return float(np.median(z[m]))


z_ini, z0 = mediana(0, 60), mediana(600, 660)
asent = 100 * (z_ini - z0) / z_ini
tend = serie.rolling("60s", center=True, min_periods=1).median().to_numpy()
res = z - tend
sigma = 1.4826 * np.median(np.abs(res - np.median(res)))
g30 = serie[serie.index >= pd.Timedelta(seconds=600)].resample("30s").median().dropna()
b, ic0, lo, hi = theilslopes(g30.to_numpy(), g30.index.total_seconds().to_numpy() / 3600)
zm = z.mean()
D, D_lo, D_hi = 100 * b / zm, 100 * lo / zm, 100 * hi / zm
g10 = serie.resample("10s").median()
m60 = g10.rolling(6, min_periods=4).median().to_numpy()
exc = 0.0
for dmin in range(10, 68):
    k = 6 * dmin
    a_, b_ = m60[:-k], m60[k:]
    ok = np.isfinite(a_) & np.isfinite(b_)
    if ok.any():
        exc = max(exc, float(np.max(np.abs(100 * (b_[ok] - a_[ok]) / a_[ok]))))
dt = np.diff(t)

print(f"muestras {len(z)} · duración {t[-1] / 60:.1f} min · intervalos > 2 s sin datos: {int((dt > 2).sum())} "
      f"(el mayor, {dt.max():.1f} s)")
print(f"asentamiento (0 a 10 min): {asent:+.3f} %  (negativo = subió)")
print(f"deriva D: {D:+.3f} %/h  (IC 95 %: {D_lo:+.3f} a {D_hi:+.3f})  · cociente con el llenado: {abs(PEND_LLENADO / D):.0f}")
print(f"ruido de corto plazo: {sigma:.4f} Ω ({100 * sigma / z0:.4f} %)")
print(f"mayor |ΔZ| entre medianas de 60 s separadas 10 a 67 min: {exc:.3f} %")

# ---------------------------------------------------------------- figura
plt.rcParams.update({"font.size": 9, "axes.grid": True, "grid.alpha": 0.3,
                     "axes.spines.top": False, "axes.spines.right": False})
coma = FuncFormatter(lambda v, _: f"{v:g}".replace(".", ",").replace("-", "\u2212"))
tg = g10.index.total_seconds().to_numpy() / 60
dz = 100 * (g10.to_numpy() - z0) / z0
dz60 = 100 * (pd.Series(tend, index=serie.index).resample("10s").median().to_numpy() - z0) / z0

fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 2.9), constrained_layout=True)
tt = np.array([10, t[-1] / 60])
ax1.fill_between(tt, PEND_RIC[0] * (tt - 10) / 60, PEND_RIC[1] * (tt - 10) / 60,
                 color="tab:orange", alpha=0.15, lw=0, label="Llenado en voluntarios (RIC)")
ax1.plot(tt, PEND_LLENADO * (tt - 10) / 60, "--", color="tab:orange", lw=1.2,
         label="Llenado en voluntarios (mediana)")
ax1.plot(tg, dz, color="tab:blue", lw=1, label="Carga fija")
ax1.axvline(10, color="0.5", ls=":", lw=1)
ax1.axhline(0, color="0.3", lw=0.6)
ax1.set_ylim(-6.5, 1)
ax1.set_xlabel("Tiempo desde el encendido (min)")
ax1.set_ylabel(r"$\Delta Z$ (%)")
ax1.set_title("(a)", loc="left")
ax1.legend(loc="lower left", fontsize=7, frameon=False)

ax2.plot(tg, dz, color="0.7", lw=0.8, label="Medianas de 10 s")
ax2.plot(tg, dz60, color="tab:blue", lw=1.2, label="Mediana móvil de 60 s")
ax2.plot(tt, 100 * (b * tt / 60 + ic0 - z0) / z0, "--", color="k", lw=1, label=f"Deriva ({D:.2f} %/h)".replace(".", ","))
ax2.axvline(10, color="0.5", ls=":", lw=1)
ax2.axhline(0, color="0.3", lw=0.6)
ax2.set_ylim(-0.25, 0.25)
ax2.set_xlabel("Tiempo desde el encendido (min)")
ax2.set_ylabel(r"$\Delta Z$ (%)")
ax2.set_title("(b)", loc="left")
ax2.legend(loc="lower right", fontsize=7, frameon=False)
for ax in (ax1, ax2):
    ax.xaxis.set_major_formatter(coma)
    ax.yaxis.set_major_formatter(coma)
    ax.set_xlim(0, 70)
fig.savefig(SALIDA)
fig.savefig("/tmp/deriva_carga_fija_preview.png", dpi=150)
print("figura:", SALIDA)
