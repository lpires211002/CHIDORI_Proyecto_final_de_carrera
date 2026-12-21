"""
Métricas y figura del registro de control en el muslo (P-003 s9) para el escrito.

Mismas definiciones que el ensayo con carga fija (figura_deriva_tesis.py):
  - deriva D = pendiente Theil-Sen de las medianas de 30 s, en % de la Z media por hora;
  - ruido de corto plazo σr = 1,4826·MAD de los residuos respecto de la mediana móvil centrada de 60 s.
Se usa el tramo con la pierna quieta, tal como se recortó en la aplicación (ediciones.json), sobre la
serie original sin suavizar. ΔZ se refiere a la mediana del primer minuto del tramo.

    python3 -B figura_control_muslo.py

Escribe ../Escrito PFC/figuras/control_muslo.pdf e imprime los valores.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter
from scipy.stats import theilslopes

AQUI = Path(__file__).resolve().parent
DATOS = AQUI.parent / "Analisis_EDA" / "datos"
SID = "ba8384cf-93bc-46e1-9d89-d5660367856f"          # P-003 s9, electrodos en el muslo
SALIDA = AQUI.parent / "Escrito PFC" / "figuras" / "control_muslo.pdf"
PEND_LLENADO = -2.93            # %/h, mediana de las 31 sesiones aptas
PEND_RIC = (-5.36, -1.76)       # %/h, RIC

m = pd.read_csv(DATOS / "mediciones" / f"{SID}.csv.gz")
ed = [e for e in json.load(open(DATOS / "ediciones.json", encoding="utf-8")) if e["session_id"] == SID][-1]
desde, hasta = ed["params"]["recorte"]["desde"], ed["params"]["recorte"]["hasta"]
m = m[(m["elapsed_time"] >= desde) & (m["elapsed_time"] <= hasta)]
t = m["elapsed_time"].to_numpy(float) - desde
z = m["impedance"].to_numpy(float)
serie = pd.Series(z, index=pd.to_timedelta(t, unit="s"))

z_ref = float(np.median(z[t < 60]))
tend = serie.rolling("60s", center=True, min_periods=1).median().to_numpy()
res = z - tend
sigma = 1.4826 * np.median(np.abs(res - np.median(res)))
g30 = serie.resample("30s").median().dropna()
b, ic0, lo, hi = theilslopes(g30.to_numpy(), g30.index.total_seconds().to_numpy() / 3600)
zm = z.mean()
D, D_lo, D_hi = 100 * b / zm, 100 * lo / zm, 100 * hi / zm
g10 = serie.resample("10s").median()
dz = 100 * (g10.to_numpy() - z_ref) / z_ref
dz60 = 100 * (pd.Series(tend, index=serie.index).resample("10s").median().to_numpy() - z_ref) / z_ref
z_fin = float(np.median(z[t > t[-1] - 60]))

print(f"tramo {t[-1] / 60:.1f} min · {len(z)} muestras · Z media {zm:.2f} Ω")
print(f"deriva D: {D:+.3f} %/h  (IC 95 %: {D_lo:+.3f} a {D_hi:+.3f})  · cociente con el llenado: {abs(PEND_LLENADO / D):.0f}")
print(f"cambio neto (primer a último minuto): {100 * (z_fin - z_ref) / z_ref:+.3f} %")
print(f"ΔZ (mediana móvil de 60 s) entre {np.nanmin(dz60):+.3f} y {np.nanmax(dz60):+.3f} %")
print(f"ruido de corto plazo: {sigma:.4f} Ω ({100 * sigma / zm:.4f} %)")

# ---------------------------------------------------------------- figura
plt.rcParams.update({"font.size": 9, "axes.grid": True, "grid.alpha": 0.3,
                     "axes.spines.top": False, "axes.spines.right": False})
coma = FuncFormatter(lambda v, _: f"{v:g}".replace(".", ",").replace("-", "\u2212"))
tg = g10.index.total_seconds().to_numpy() / 60
tt = np.array([0, t[-1] / 60])

fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 2.9), constrained_layout=True)
ax1.fill_between(tt, PEND_RIC[0] * tt / 60, PEND_RIC[1] * tt / 60,
                 color="tab:orange", alpha=0.15, lw=0, label="Llenado en voluntarios (RIC)")
ax1.plot(tt, PEND_LLENADO * tt / 60, "--", color="tab:orange", lw=1.2,
         label="Llenado en voluntarios (mediana)")
ax1.plot(tg, dz, color="tab:blue", lw=1, label="Muslo (control)")
ax1.axhline(0, color="0.3", lw=0.6)
ax1.set_ylim(-6.5, 1)
ax1.set_xlabel("Tiempo (min)")
ax1.set_ylabel(r"$\Delta Z$ (%)")
ax1.set_title("(a)", loc="left")
ax1.legend(loc="lower left", fontsize=7, frameon=False)

ax2.plot(tg, dz, color="0.7", lw=0.8, label="Medianas de 10 s")
ax2.plot(tg, dz60, color="tab:blue", lw=1.2, label="Mediana móvil de 60 s")
ax2.plot(tt, 100 * (b * tt / 60 + ic0 - z_ref) / z_ref, "--", color="k", lw=1,
         label=f"Deriva ({D:.2f} %/h)".replace(".", ","))
ax2.axhline(0, color="0.3", lw=0.6)
ax2.set_ylim(-0.25, 0.4)
ax2.set_xlabel("Tiempo (min)")
ax2.set_ylabel(r"$\Delta Z$ (%)")
ax2.set_title("(b)", loc="left")
ax2.legend(loc="lower right", fontsize=7, frameon=False)
for ax in (ax1, ax2):
    ax.xaxis.set_major_formatter(coma)
    ax.yaxis.set_major_formatter(coma)
    ax.set_xlim(0, 65)
fig.savefig(SALIDA)
fig.savefig("/tmp/control_muslo_preview.png", dpi=150)
print("figura:", SALIDA)
