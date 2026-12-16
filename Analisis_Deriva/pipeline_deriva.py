"""
Pipeline de análisis de deriva: editá solo la sección CONFIG y ejecutá.

    python pipeline_deriva.py

Requiere que analisis_deriva.py esté en la misma carpeta.
Genera, junto al CSV de datos:
    <nombre>_reporte.txt   reporte completo
    <nombre>_analisis.png  gráficos
    <nombre>_resumen.csv   métricas en una fila (para comparar varios tests)
"""
import io
import os
from contextlib import redirect_stdout

import pandas as pd

import analisis_deriva as ad

# =============================== CONFIG ======================================
CSV_PATH = r"chidori_p_001_s1_2026-12-16.txt"   # <-- ÚNICO CAMBIO OBLIGATORIO

NOMINAL = 150        # valor nominal de la carga (Ω)
REAL = 148.6     # valor medido con multímetro (Ω), o None si no lo tenés
TOLERANCIA_PCT = 5   # tolerancia de la resistencia (%)
VENTANA_MOVIL = 15     # muestras de la media móvil

COL_T = None           # nombre de la columna de tiempo, o None para autodetectar
COL_Z = None           # nombre de la columna de impedancia, o None para autodetectar

CAL_CSV_PATH = None    # CSV de calibración con columnas real,medido; o None para omitir
# =============================================================================


def main():
    base = os.path.splitext(CSV_PATH)[0]

    df = ad.leer_csv(CSV_PATH, COL_T, COL_Z)
    r, pend, ord_, z_mm = ad.estadisticas(df, NOMINAL, REAL, TOLERANCIA_PCT, VENTANA_MOVIL)

    # Reporte: se imprime en pantalla y se guarda en .txt
    buf = io.StringIO()
    with redirect_stdout(buf):
        ad.imprimir(r, NOMINAL, REAL)
        if CAL_CSV_PATH:
            c = ad.calibracion(CAL_CSV_PATH, NOMINAL)
            print("\n" + "=" * 62)
            print("CALIBRACIÓN (real = a·medido + b)")
            print("=" * 62)
            print(c["tabla"].round(4).to_string(index=False))
            print(f"\na (ganancia) = {c['ganancia_a']:.6f}")
            print(f"b (offset)   = {c['offset_b']:.4f} Ω")
            print(f"RMSE tras calibrar = {c['rmse_post_cal']:.4f} Ω")
            print(f"Firmware: Z_corr = {c['ganancia_a']:.6f} * Z + ({c['offset_b']:.4f});")
    texto = buf.getvalue()
    print(texto)
    with open(base + "_reporte.txt", "w", encoding="utf-8") as f:
        f.write(texto)

    # Gráficos
    ad.graficar(df, r, pend, ord_, z_mm, NOMINAL, REAL, base + "_analisis.png")

    # Resumen en una fila
    claves = ["muestras", "duracion_min", "media", "mediana", "desvio_std", "pico_a_pico",
              "error_vs_nominal_ohm", "error_vs_nominal_pct", "pendiente_ohm_h",
              "deriva_ppm_h", "deriva_max_ventana_ohm", "ruido_muestra_a_muestra",
              "std_filtrada"]
    fila = {k: r[k] for k in claves}
    if REAL is not None:
        fila["error_vs_real_ohm"] = r["error_vs_real_ohm"]
        fila["error_vs_real_pct"] = r["error_vs_real_pct"]
    pd.DataFrame([fila]).to_csv(base + "_resumen.csv", index=False)
    print(f"Archivos guardados junto a: {CSV_PATH}")


if __name__ == "__main__":
    main()
