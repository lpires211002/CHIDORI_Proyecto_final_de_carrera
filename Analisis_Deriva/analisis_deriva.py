#!/usr/bin/env python3
"""
Análisis de test de deriva con carga fija + calibración opcional.
Acepta .csv genérico o el .txt de sesión de Chidori.

Uso básico:
    python analisis_deriva.py datos.csv --nominal 150

Con valor real medido con multímetro:
    python analisis_deriva.py datos.csv --nominal 150 --real 149.8

Con tolerancia de la resistencia (1 % por defecto) y ventana de promedio móvil:
    python analisis_deriva.py datos.csv --nominal 150 --tol 1 --ventana 15

Calibración con varias resistencias (CSV con columnas real,medido):
    python analisis_deriva.py datos.csv --nominal 150 --cal calibracion.csv

Requiere: pandas, numpy, matplotlib  (pip install pandas numpy matplotlib)
"""
import argparse
import sys

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt


# ----------------------------------------------------------------------------
# Lectura del CSV
# ----------------------------------------------------------------------------
def leer_txt(path):
    """Lee el .txt de sesión de Chidori: bloques '=== ... ===' y una tabla
    tabulada (tiempo_s, impedancia_ohm, tasa_ohm_min) tras '=== MEDICIONES ==='."""
    import io
    with open(path, encoding="utf-8-sig") as f:
        lineas = f.read().splitlines()

    idx = next((i for i, l in enumerate(lineas)
                if l.strip().lower().startswith("tiempo_s")), None)
    if idx is None:
        sys.exit("No encontré la tabla de mediciones (línea que empieza con 'tiempo_s').")

    # Metadatos: líneas 'Clave: valor' antes de la tabla
    meta = {}
    for l in lineas[:idx]:
        if ":" in l and not l.startswith("==="):
            k, v = l.split(":", 1)
            meta[k.strip()] = v.strip()

    # Tabla: hasta el próximo bloque '===' o el final
    fin = next((i for i in range(idx + 1, len(lineas)) if lineas[i].startswith("===")),
               len(lineas))
    bloque = "\n".join(l for l in lineas[idx:fin] if l.strip())
    df = pd.read_csv(io.StringIO(bloque), sep="\t")
    df.columns = [c.strip().lower() for c in df.columns]
    out = pd.DataFrame({
        "t": pd.to_numeric(df["tiempo_s"], errors="coerce"),
        "z": pd.to_numeric(df["impedancia_ohm"], errors="coerce"),
    }).dropna().sort_values("t").reset_index(drop=True)
    out.attrs["meta"] = meta
    return out


def leer_csv(path, col_t=None, col_z=None):
    if str(path).lower().endswith(".txt"):
        return leer_txt(path)
    # sep=None + engine python detecta coma, punto y coma, tab, etc.
    df = pd.read_csv(path, sep=None, engine="python", decimal=",")
    # Si el decimal era punto, pandas lo deja como texto con decimal=","; reintento
    for c in df.columns:
        if df[c].dtype == object:
            df[c] = pd.to_numeric(df[c].astype(str).str.replace(",", "."), errors="coerce")

    cols = {c: str(c).strip().lower() for c in df.columns}

    def buscar(claves):
        for c, n in cols.items():
            if any(k in n for k in claves):
                return c
        return None

    col_t = col_t or buscar(["tiempo", "time", "t (s)", "t_s", "seg"]) or \
        next((c for c, n in cols.items() if n in ("t", "ts", "t_s")), None)
    col_z = col_z or buscar(["imped", "z", "ohm", "ω", "resist"])

    if col_t is None or col_z is None:
        # Fallback: primera columna = tiempo, segunda = impedancia
        if df.shape[1] >= 2:
            col_t, col_z = df.columns[0], df.columns[1]
            print(f"[aviso] No reconocí los nombres de columna; uso '{col_t}' como tiempo "
                  f"y '{col_z}' como impedancia.")
        else:
            sys.exit("El CSV necesita al menos dos columnas (tiempo, impedancia).")

    out = df[[col_t, col_z]].dropna().copy()
    out.columns = ["t", "z"]
    out = out.sort_values("t").reset_index(drop=True)
    return out


# ----------------------------------------------------------------------------
# Cálculos
# ----------------------------------------------------------------------------
def estadisticas(df, nominal, real, tol_pct, ventana):
    t = df["t"].to_numpy(float)
    z = df["z"].to_numpy(float)
    dur = t[-1] - t[0]
    dt = np.diff(t)
    ref = real if real is not None else nominal

    r = {}
    r["muestras"] = len(z)
    r["duracion_s"] = dur
    r["duracion_min"] = dur / 60
    r["periodo_muestreo_mediano_s"] = float(np.median(dt))

    # Estadística básica
    r["media"] = z.mean()
    r["mediana"] = float(np.median(z))
    r["desvio_std"] = z.std(ddof=1)
    r["min"] = z.min()
    r["max"] = z.max()
    r["pico_a_pico"] = z.max() - z.min()
    r["pico_a_pico_pct_media"] = 100 * r["pico_a_pico"] / r["media"]

    # Exactitud
    r["error_vs_nominal_ohm"] = r["media"] - nominal
    r["error_vs_nominal_pct"] = 100 * (r["media"] - nominal) / nominal
    lo, hi = nominal * (1 - tol_pct / 100), nominal * (1 + tol_pct / 100)
    r["banda_tolerancia"] = (lo, hi)
    r["media_dentro_de_tolerancia"] = lo <= r["media"] <= hi
    if real is not None:
        r["error_vs_real_ohm"] = r["media"] - real
        r["error_vs_real_pct"] = 100 * (r["media"] - real) / real

    # Deriva: pendiente por regresión lineal
    pend, ord_ = np.polyfit(t - t[0], z, 1)  # Ω/s
    r["pendiente_ohm_h"] = pend * 3600
    r["deriva_ppm_h"] = pend * 3600 / ref * 1e6
    r["deriva_lineal_total_ohm"] = pend * dur
    # Residuo respecto a la recta (ondulación no lineal)
    resid = z - (pend * (t - t[0]) + ord_)
    r["desvio_residuo_lineal"] = resid.std(ddof=1)

    # Deriva máxima en cualquier ventana de 1 h (o toda la duración si es menor)
    vent_s = min(3600.0, dur)
    # Suavizo para no medir ruido como deriva
    z_s = pd.Series(z).rolling(max(3, ventana), center=True, min_periods=1).mean().to_numpy()
    mejor = 0.0
    j = 0
    for i in range(len(t)):
        while j < len(t) and t[j] - t[i] <= vent_s:
            j += 1
        seg = z_s[i:j]
        if len(seg) > 1:
            mejor = max(mejor, seg.max() - seg.min())
    r["deriva_max_ventana_ohm"] = mejor
    r["ventana_deriva_s"] = vent_s
    r["deriva_max_ventana_ppm"] = mejor / ref * 1e6

    # Ruido antes/después de promedio móvil
    z_mm = pd.Series(z).rolling(ventana, center=True, min_periods=ventana).mean().dropna()
    r["ventana_movil"] = ventana
    r["std_sin_filtrar"] = r["desvio_std"]
    r["std_filtrada"] = z_mm.std(ddof=1)
    r["pp_filtrada"] = z_mm.max() - z_mm.min()
    # Ruido muestra a muestra (independiente de la deriva lenta)
    r["ruido_muestra_a_muestra"] = np.diff(z).std(ddof=1) / np.sqrt(2)

    # Desviación de Allan (sencilla, solapada) para ver el mejor tiempo de promediado
    r["allan"] = allan(z, float(np.median(dt)))
    return r, pend, ord_, z_mm


def allan(z, tau0, n_puntos=20):
    n = len(z)
    ms = np.unique(np.logspace(0, np.log10(max(2, n // 4)), n_puntos).astype(int))
    res = []
    for m in ms:
        if 2 * m > n:
            continue
        medias = np.convolve(z, np.ones(m) / m, mode="valid")[::m]
        if len(medias) < 2:
            continue
        av = 0.5 * np.mean(np.diff(medias) ** 2)
        res.append((m * tau0, np.sqrt(av)))
    return res


def calibracion(path, nominal):
    cal = pd.read_csv(path, sep=None, engine="python", decimal=",")
    cal.columns = [str(c).strip().lower() for c in cal.columns]
    cr = next((c for c in cal.columns if "real" in c or "mult" in c), cal.columns[0])
    cm = next((c for c in cal.columns if "med" in c or "equipo" in c), cal.columns[1])
    x = cal[cm].to_numpy(float)   # lo que mide tu equipo
    y = cal[cr].to_numpy(float)   # valor real (multímetro)
    a, b = np.polyfit(x, y, 1)    # real = a*medido + b
    pred = a * x + b
    res = {
        "ganancia_a": a,
        "offset_b": b,
        "rmse_post_cal": float(np.sqrt(np.mean((y - pred) ** 2))),
        "error_pre_ohm": x - y,
        "error_pre_pct": 100 * (x - y) / y,
        "error_post_ohm": pred - y,
        "tabla": pd.DataFrame({"real": y, "medido": x, "corregido": pred,
                               "err_pre_%": 100 * (x - y) / y,
                               "err_post_%": 100 * (pred - y) / y}),
    }
    return res


# ----------------------------------------------------------------------------
# Reporte y gráficos
# ----------------------------------------------------------------------------
def imprimir(r, nominal, real):
    print("=" * 62)
    print("RESULTADOS DEL TEST DE DERIVA")
    print("=" * 62)
    print(f"Muestras: {r['muestras']}   Duración: {r['duracion_s']:.0f} s "
          f"({r['duracion_min']:.1f} min)   Ts mediano: {r['periodo_muestreo_mediano_s']:.2f} s")
    print("\n-- Estadística --")
    print(f"Media:            {r['media']:.4f} Ω")
    print(f"Mediana:          {r['mediana']:.4f} Ω")
    print(f"Desvío estándar:  {r['desvio_std']:.4f} Ω")
    print(f"Mín / Máx:        {r['min']:.4f} / {r['max']:.4f} Ω")
    print(f"Pico a pico:      {r['pico_a_pico']:.4f} Ω ({r['pico_a_pico_pct_media']:.3f} % de la media)")
    print("\n-- Exactitud --")
    print(f"Error vs nominal ({nominal} Ω): {r['error_vs_nominal_ohm']:+.4f} Ω "
          f"({r['error_vs_nominal_pct']:+.3f} %)")
    lo, hi = r["banda_tolerancia"]
    print(f"Banda de tolerancia del componente: {lo:.2f} – {hi:.2f} Ω -> "
          f"media {'DENTRO' if r['media_dentro_de_tolerancia'] else 'FUERA'}")
    if real is not None:
        print(f"Error vs real ({real} Ω):     {r['error_vs_real_ohm']:+.4f} Ω "
              f"({r['error_vs_real_pct']:+.3f} %)")
    print("\n-- Deriva --")
    print(f"Pendiente lineal:       {r['pendiente_ohm_h']:+.4f} Ω/h ({r['deriva_ppm_h']:+.0f} ppm/h)")
    print(f"Deriva lineal total:    {r['deriva_lineal_total_ohm']:+.4f} Ω en el test")
    print(f"Desvío del residuo (ondulación no lineal): {r['desvio_residuo_lineal']:.4f} Ω")
    print(f"Deriva máx. en ventana de {r['ventana_deriva_s']/60:.0f} min "
          f"(señal suavizada): {r['deriva_max_ventana_ohm']:.4f} Ω "
          f"({r['deriva_max_ventana_ppm']:.0f} ppm)")
    print("\n-- Ruido --")
    print(f"Ruido muestra a muestra (estimado): {r['ruido_muestra_a_muestra']:.4f} Ω")
    print(f"Desvío sin filtrar:                 {r['std_sin_filtrar']:.4f} Ω")
    print(f"Desvío con media móvil (N={r['ventana_movil']}):     {r['std_filtrada']:.4f} Ω "
          f"(pico a pico {r['pp_filtrada']:.4f} Ω)")
    print("\n-- Desviación de Allan (τ [s] : σ [Ω]) --")
    for tau, s in r["allan"]:
        print(f"  {tau:8.1f} : {s:.4f}")
    print("  (el mínimo indica el tiempo de promediado óptimo antes de que domine la deriva)")


def graficar(df, r, pend, ord_, z_mm, nominal, real, salida):
    t, z = df["t"].to_numpy(), df["z"].to_numpy()
    fig, ax = plt.subplots(3, 1, figsize=(10, 10))

    ax[0].plot(t, z, lw=0.7, label="medición")
    ax[0].plot(t[: len(z_mm)] if False else z_mm.index.map(lambda i: t[i]), z_mm.values,
               lw=1.5, label=f"media móvil N={r['ventana_movil']}")
    ax[0].plot(t, pend * (t - t[0]) + ord_, "--", lw=1, label="tendencia lineal")
    ax[0].axhline(nominal, color="gray", ls=":", label=f"nominal {nominal} Ω")
    if real is not None:
        ax[0].axhline(real, color="green", ls=":", label=f"real {real} Ω")
    ax[0].set_xlabel("tiempo (s)")
    ax[0].set_ylabel("impedancia (Ω)")
    ax[0].set_title("Test de deriva")
    ax[0].legend(fontsize=8)
    ax[0].grid(alpha=0.3)

    ax[1].hist(z, bins=40)
    ax[1].axvline(r["media"], color="r", label=f"media {r['media']:.3f} Ω")
    ax[1].set_xlabel("impedancia (Ω)")
    ax[1].set_ylabel("cuentas")
    ax[1].legend()
    ax[1].grid(alpha=0.3)

    if r["allan"]:
        taus, sig = zip(*r["allan"])
        ax[2].loglog(taus, sig, "o-")
    ax[2].set_xlabel("τ (s)")
    ax[2].set_ylabel("σ Allan (Ω)")
    ax[2].set_title("Desviación de Allan")
    ax[2].grid(alpha=0.3, which="both")

    fig.tight_layout()
    fig.savefig(salida, dpi=150)
    print(f"\nGráfico guardado en: {salida}")


def main():
    p = argparse.ArgumentParser(description="Análisis de deriva de impedancia con carga fija.")
    p.add_argument("csv")
    p.add_argument("--nominal", type=float, default=150.0, help="valor nominal de la carga (Ω)")
    p.add_argument("--real", type=float, default=None, help="valor medido con multímetro (Ω)")
    p.add_argument("--tol", type=float, default=1.0, help="tolerancia de la resistencia (%%)")
    p.add_argument("--ventana", type=int, default=15, help="muestras de la media móvil")
    p.add_argument("--col-t", default=None, help="nombre de la columna de tiempo")
    p.add_argument("--col-z", default=None, help="nombre de la columna de impedancia")
    p.add_argument("--cal", default=None, help="CSV de calibración con columnas real,medido")
    p.add_argument("--salida", default="analisis_deriva.png")
    p.add_argument("--no-plot", action="store_true")
    a = p.parse_args()

    df = leer_csv(a.csv, a.col_t, a.col_z)
    r, pend, ord_, z_mm = estadisticas(df, a.nominal, a.real, a.tol, a.ventana)
    imprimir(r, a.nominal, a.real)

    if a.cal:
        c = calibracion(a.cal, a.nominal)
        print("\n" + "=" * 62)
        print("CALIBRACIÓN (real = a·medido + b)")
        print("=" * 62)
        print(c["tabla"].round(4).to_string(index=False))
        print(f"\na (ganancia) = {c['ganancia_a']:.6f}")
        print(f"b (offset)   = {c['offset_b']:.4f} Ω")
        print(f"RMSE tras calibrar = {c['rmse_post_cal']:.4f} Ω")
        print("Si a ≈ 1 y b ≠ 0 el error es un offset; si a ≠ 1 es proporcional.")
        print(f"Firmware: Z_corr = {c['ganancia_a']:.6f} * Z + ({c['offset_b']:.4f});")

    if not a.no_plot:
        graficar(df, r, pend, ord_, z_mm, a.nominal, a.real, a.salida)


if __name__ == "__main__":
    main()