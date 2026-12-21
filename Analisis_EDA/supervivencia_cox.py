"""
Chidori · Etapa III · análisis de supervivencia (modelo de Cox con covariables que cambian en el tiempo).

    python supervivencia_cox.py

Lee salidas/sesiones_etiquetadas.csv, salidas/series/ (de etiquetar.py) y datos/eventos.csv, y escribe
salidas/pipeline/cox.csv con la tabla de la tesis.

Formato de intervalos de inicio y fin: cada sesión apta aporta un intervalo por minuto desde el basal
hasta la marca M (el evento). Covariables, actualizadas en cada minuto:
    caida   caída de la impedancia desde el basal, -ΔZ(t), en puntos porcentuales (medianas de 1 min)
    W{L}    agua que llegó a la vejiga con retardo medio L (gamma de forma 3), en unidades de 100 mL
Modelos: cada covariable por separado; la caída estratificada por participante; caída + W30 juntos.
IC 95 % del HR por bootstrap de participantes (300 remuestreos); p de razón de verosimilitud (trata a
las sesiones como independientes); supuesto de riesgos proporcionales: correlación de Spearman entre
los residuos de Schoenfeld y el tiempo del evento.
"""
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats
from statsmodels.duration.hazard_regression import PHReg

BASE = Path(__file__).resolve().parent
SAL = BASE / "salidas"
REZAGOS = (0, 30, 60, 90)
B = 300
rng = np.random.default_rng(2026)

ses = pd.read_csv(SAL / "sesiones_etiquetadas.csv")
A = ses[ses["apta"] == "si"].copy()
ev = pd.read_csv(BASE / "datos" / "eventos.csv")
agua = ev[ev["kind"] == "water"]


def minuto(r, paso=10):
    """Medianas de 1 min de ΔZ (%) entre el basal y la marca M, sobre la tendencia sin artefactos."""
    s = pd.read_csv(SAL / "series" / f"{r.session_id}.csv.gz")
    t, tend = s["t_s"].to_numpy(float), s["tendencia_ohm"].to_numpy(float)
    bordes = np.arange(t[0], t[-1] + paso, paso)
    idx = np.clip(np.digitize(t, bordes) - 1, 0, len(bordes) - 2)
    n = pd.Series(np.ones(len(t))).groupby(idx).size().reindex(range(len(bordes) - 1))
    tc = bordes[:-1] + paso / 2
    zt = np.where(n.isna().to_numpy(), np.nan, np.interp(tc, t, tend))
    g = pd.DataFrame({"t": (tc - r.t_basal_s) / 60, "dz": 100 * (zt - r.z0_ohm) / r.z0_ohm})
    g = g[(tc >= r.t_basal_s) & (tc <= r.t_fin_s)].dropna()
    m = g.groupby(np.floor(g["t"]).astype(int)).agg(t=("t", "mean"), y=("dz", "median"))
    return m["t"].to_numpy(), m["y"].to_numpy()


def agua_llegada(r, t, L):
    w = agua[agua["session_id"] == r.session_id]
    tk = (w["elapsed_time"].to_numpy(float) - r.t_basal_s) / 60
    vk = w["amount_ml"].fillna(0).to_numpy(float) / 100            # unidades de 100 mL
    dt = t[:, None] - tk[None, :]
    k = (dt >= 0).astype(float) if L == 0 else stats.gamma.cdf(np.clip(dt, 0, None), a=3, scale=L / 3)
    return k @ vk


filas = []
for r in A.itertuples():
    t, y = minuto(r)
    tiene = (agua["session_id"] == r.session_id).any()
    W = {L: agua_llegada(r, t, L) if tiene else None for L in REZAGOS}
    ini = np.concatenate([[0.0], t[:-1]])
    cov = np.concatenate([[0], np.arange(len(t) - 1)])            # covariable al inicio del intervalo
    for j in np.where(t > ini)[0]:
        d = dict(sid=r.session_id, pac=r.paciente, start=ini[j], stop=t[j], ev=0, caida=-y[cov[j]], tomas=tiene)
        for L in REZAGOS:
            d[f"W{L}"] = W[L][cov[j]] if tiene else np.nan
        filas.append(d)
    filas[-1]["ev"] = 1
CP = pd.DataFrame(filas)


def phreg(df, cols, strata=None):
    return PHReg(df["stop"].values, df[cols].values, status=df["ev"].values, entry=df["start"].values,
                 strata=df[strata].values if strata else None)


def ajuste(df, cols, nombre, strata=None):
    m = phreg(df, cols, strata)
    f = m.fit(disp=0)
    p_lrt = stats.chi2.sf(2 * (f.llf - m.loglike(np.zeros(len(cols)))), len(cols))
    pacs = df["pac"].unique()
    grupos = {p: df[df["pac"] == p] for p in pacs}
    bs = []
    for _ in range(B):
        sel = rng.choice(pacs, len(pacs), replace=True)
        db = pd.concat([grupos[p].assign(pac=f"{p}#{i}") for i, p in enumerate(sel)])
        try:
            bs.append(phreg(db, cols, strata).fit(disp=0).params)
        except Exception:
            pass
    bs = np.array(bs)
    ev_ = df["ev"].values == 1
    sr = f.schoenfeld_residuals
    out = []
    for k, c in enumerate(cols):
        lo, hi = np.nanpercentile(bs[:, k], [2.5, 97.5])
        ph = stats.spearmanr(df["stop"].values[ev_], sr[ev_, k], nan_policy="omit")
        out.append(dict(modelo=nombre, covariable=c, sesiones=df["sid"].nunique(), HR=np.exp(f.params[k]),
                        IC95_inf=np.exp(lo), IC95_sup=np.exp(hi), p_LRT=p_lrt,
                        rho_Schoenfeld=ph.statistic, p_Schoenfeld=ph.pvalue))
    return out


D = CP[CP["tomas"]]
T = []
for L in REZAGOS:
    T += ajuste(D, [f"W{L}"], f"agua, L = {L} min")
T += ajuste(CP, ["caida"], "caída")
T += ajuste(CP, ["caida"], "caída, estratificado por participante", strata="pac")
T += ajuste(D, ["caida", "W30"], "caída + agua (L = 30 min)")
T = pd.DataFrame(T)
(SAL / "pipeline").mkdir(parents=True, exist_ok=True)
T.to_csv(SAL / "pipeline" / "cox.csv", index=False)
pd.set_option("display.width", 200)
print(T.round(3).to_string(index=False))
