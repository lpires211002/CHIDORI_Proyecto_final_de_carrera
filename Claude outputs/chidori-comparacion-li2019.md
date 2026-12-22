# Chidori vs. literatura: ¿es comparable la caída de impedancia?

## Cómo midieron Li et al. 2019

[Li 2019](https://doi.org/10.1186/s12938-019-0651-4) definen VCR = |V − V0| / V0 × 100, con V0 la primera medición y V la última. Midieron una vez cada 5 min. Protocolo:

- 8 voluntarios sanos de 23 a 25 años.
- Vaciaron la vejiga, tomaron 1000 mL de agua destilada y se acostaron quietos.
- Excitación de 1 mA pp a 10 kHz.
- Midieron hasta tener un deseo fuerte de orinar.

El trabajo **no informa cuánto duró cada sesión** ni el volumen orinado.

Resultados en M3–M4, su par más sensible: VCR 27,5 ± 14,7 %, con un rango por sujeto de 14,3 a 57,6 %. La simulación 2D daba 63,9 %.

## La misma métrica con nuestros datos (primera vs. última medición, terminando en el deseo)

| Registro | Variación primera → última |
|---|---|
| Sesión con la configuración de Li (P-003 s10, 57 min desde el basal) | 6,2 % |
| Arreglo compacto, mediana de 31 sesiones | 3,4 % (máximo 9,6 %) |
| Arreglo compacto, mediana de P-003 | 4,5 % |
| Li 2019, M3–M4 | 27,5 ± 14,7 % (mínimo 14,3 %) |
| Shida y Yagami 2006, 1 voluntario, 100 kHz, misma métrica que nuestra caída C | ≈ 8 % (7–9 % dominante; 5–12 %) |
| Nuestra caída C: configuración de Li / arreglo compacto (mediana) | 5,25 % / 2,18 % |

## Por qué no vale extrapolar a 4 h

1. El VCR de Li es un cambio de punto final a punto final, ambos en el deseo fuerte, no una tasa. Nuestra sesión también terminó en el deseo, a los 57 min, así que el valor equivalente es 6,2 %.
2. Llevar 5,6 %/h a 4 h supone que la vejiga se siguió llenando tres horas más después del deseo, cosa que no ocurrió.
3. Li no informa la duración. Cualquier comparación en %/h requiere inventar un dato que no está.
4. Ningún estudio midió el volumen, así que tampoco se puede normalizar por mL.

Conclusión: medido igual, 6,2 % queda debajo del sujeto más bajo de Li (14,3 %). La caída de esa sesión (5,25 %) entra en el extremo bajo del rango de Shida y Yagami. La literatura tampoco coincide entre sí: Li y Shida obtuvieron unas 3,5 veces de diferencia con protocolos parecidos (1 L de agua, posición acostada, electrodos laterales).

## Otra literatura relevante

- [Shida y Yagami 2006](https://doi.org/10.1109/IECON.2006.347460) (leído el PDF):
  - Un voluntario de unos 25 años y 64 kg, que tomaba 1 L de agua y medía acostado en el piso.
  - LCR meter a 100 kHz, en registro continuo.
  - Electrodos de corriente a ambos lados de la cadera; electrodos de tensión separados 80 mm, por debajo del ombligo.
  - Métrica pZ = (Z − Z0)/Z0, con Z0 tomado justo después de orinar y la caída medida hasta la micción siguiente. Es la misma estructura que nuestra caída C.
  - Resultado: alrededor del 8 % en cada ciclo, con 7 a 9 % dominante en el histograma de 40 ciclos (rango de 5 a 12 %).
  - Los ciclos duraron unos 20 a 48 min (leído a ojo de su Fig. 11).
  - Las curvas antes y después de orinar tienen una dependencia con la frecuencia similar entre 50 kHz y 1 MHz.
  - La respiración profunda mueve la impedancia en algunos puntos porcentuales (Fig. 9).
  - Comparación con nuestros datos: la sesión con la configuración de Li (C = 5,25 %) cae en el extremo bajo de su rango; el arreglo compacto (mediana de 2,18 %, RIC 1,06 a 3,45 %) queda por debajo.
- [Crane et al. 2025, npj Digit Med](https://doi.org/10.1038/s41746-025-01441-4) (simulación, gemelo digital anatómico): la sensibilidad a la vejiga varía mucho según el par de electrodos. Entre 5 y 200 kHz la frecuencia casi no cambia qué pares son sensibles (r = 0,999 entre frecuencias).
- [Crane et al. 2025, Sensors](https://doi.org/10.3390/s25247635) (simulación, 15 anatomías virtuales, mismo grupo): la circunferencia de cintura es el factor dominante, la grasa subcutánea pesa bastante y la frecuencia, entre 10 y 250 kHz, tiene efectos comparativamente menores.
- [Leonhäuser et al. 2018](https://doi.org/10.1186/s12938-018-0526-0) (EIT a 50 kHz, 10 voluntarios): informa volúmenes estimados, no un cambio porcentual, así que no sirve para esta comparación.

## Implicancia para el escrito

El argumento de 10 kHz vs 50 kHz en la discusión queda debilitado por las dos simulaciones del grupo de Crane. Conviene presentarlo como un factor menor y dar más peso a la geometría, al protocolo y a la anatomía de cada participante.
