import { repos } from '../db/repos.js';
import { auth } from './auth.js';
import { elemento, crearFormulario, mostrarDialogo, tarjetaEstadistica, listaRegistros, listaPaginada, formatearFecha, hoyISO } from '../ui.js';

const FRECUENCIA_DEFECTO = { deshija: 45, dermaticida: 120, fertilizacion: 22 };
const NOMBRE_LABOR = { deshija: 'deshija', dermaticida: 'nematicida', fertilizacion: 'fertilización' };

// La variedad se guarda como una etiqueta [Variedad: X] dentro del mismo
// campo de observaciones (no tiene columna propia) — separa/une para poder
// editarla como un campo aparte del resto del texto.
function separarVariedad(observaciones) {
  const match = /\[Variedad: ([^\]]+)\]/.exec(observaciones || '');
  const limpio = (observaciones || '').replace(/\s*\[Variedad: [^\]]+\]/, '').trim();
  return { variedad: match ? match[1] : '', limpio };
}

async function esAdministrador() {
  const sesion = await auth.sesionActual();
  return sesion?.usuario?.rol === 'administrador';
}

async function opcionesAreas(fincaId) {
  const areas = fincaId && fincaId !== 'todas' ? await repos.listarPorFinca('areas', fincaId) : [];
  return areas.sort((a, b) => a.orden - b.orden).map((a) => ({ value: a.id, label: a.nombre }));
}

export async function obtenerFrecuenciaDias(tipoLabor) {
  const config = await repos.listarTodos('configuracion_frecuencias');
  const fila = config.find((c) => c.tipo_labor === tipoLabor);
  return fila ? Number(fila.dias) : FRECUENCIA_DEFECTO[tipoLabor];
}

function sumarDias(fechaISO, dias) {
  const fecha = new Date(fechaISO + 'T00:00:00');
  fecha.setDate(fecha.getDate() + dias);
  return fecha.toISOString().slice(0, 10);
}

function estadoProximaFecha(proximaFechaISO) {
  if (!proximaFechaISO) return null;
  const hoy = hoyISO();
  const enSieteDias = sumarDias(hoy, 7);
  if (proximaFechaISO < hoy) return { texto: '🔴 Atrasada', clase: 'insignia--rojo' };
  if (proximaFechaISO <= enSieteDias) return { texto: '🟡 Próxima', clase: 'insignia--ambar' };
  return { texto: '🟢 Programada', clase: 'insignia--verde' };
}

/** Usado también por calendario.js y el dashboard para las alertas de labores. */
export async function laboresConEstado(fincaId) {
  const tablas = ['labores_deshija', 'labores_dermaticida', 'labores_fertilizacion'];
  const resultado = [];
  for (const tabla of tablas) {
    const filas = await repos.listarPorFinca(tabla, fincaId);
    for (const fila of filas) {
      resultado.push({ ...fila, tabla, estado: estadoProximaFecha(fila.proxima_fecha) });
    }
  }
  return resultado;
}

function formularioSimple(nombre, fincaId, extraCampos, alGuardarExtra) {
  return crearFormulario({
    textoBoton: 'Guardar',
    campos: extraCampos,
    alGuardar: async (valores) => {
      const sesion = await auth.sesionActual();
      await alGuardarExtra(valores, sesion);
    },
  });
}

async function renderizarSiembra(contenedor, contexto) {
  contenedor.innerHTML = '';
  const [areas, filas, esAdmin, todasLasAreas, todasLasFincas] = await Promise.all([
    opcionesAreas(contexto.fincaId),
    repos.listarPorFinca('labores_siembra', contexto.fincaId),
    esAdministrador(),
    repos.listarTodos('areas'), // nombre del área para la lista — aparte de `areas` (que se limita a la finca activa, para los selects de los formularios)
    repos.listarTodos('fincas'),
  ]);
  const nombreArea = Object.fromEntries(todasLasAreas.map((a) => [a.id, a.nombre]));
  const nombreFinca = Object.fromEntries(todasLasFincas.map((f) => [f.id, f.nombre]));
  const ordenadas = filas.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));

  if (contexto.fincaId !== 'todas') {
    const form = crearFormulario({
      textoBoton: '🌱 Registrar siembra',
      campos: [
        { nombre: 'fecha', etiqueta: 'Fecha', tipo: 'date', requerido: true, valor: hoyISO() },
        { nombre: 'area_id', etiqueta: 'Área', tipo: 'select', requerido: true, opciones: areas },
        { nombre: 'nombre', etiqueta: 'Nombre / referencia', tipo: 'text' },
        { nombre: 'cantidad', etiqueta: 'Cantidad sembrada', tipo: 'number', paso: '0.01' },
        { nombre: 'variedad', etiqueta: 'Variedad', tipo: 'select', opciones: [{ value: 'Plátano', label: 'Plátano' }, { value: 'Banano', label: 'Banano' }, { value: 'FHIA', label: 'FHIA' }] },
        { nombre: 'observaciones', etiqueta: 'Observaciones', tipo: 'textarea' },
      ],
      alGuardar: async (valores) => {
        const sesion = await auth.sesionActual();
        await repos.crear('labores_siembra', {
          finca_id: contexto.fincaId,
          area_id: valores.area_id || null,
          fecha: valores.fecha,
          nombre: valores.nombre || null,
          cantidad: valores.cantidad ? Number(valores.cantidad) : null,
          variedad_id: null,
          responsable_id: sesion?.usuario?.id ?? null,
          observaciones: (valores.observaciones || '') + (valores.variedad ? ` [Variedad: ${valores.variedad}]` : ''),
        });
        await renderizarSiembra(contenedor, contexto);
      },
    });
    contenedor.appendChild(form);
  }

  contenedor.appendChild(elemento('h2', { class: 'titulo-pantalla', style: 'font-size:1.1rem', texto: 'Siembras registradas' }));
  contenedor.appendChild(
    listaPaginada(ordenadas, 15, (filasPagina) => listaRegistros(
      filasPagina,
      (f) => {
        const { variedad, limpio } = separarVariedad(f.observaciones);
        return {
          titulo: `${contexto.fincaId === 'todas' ? `${nombreFinca[f.finca_id] ?? 'Finca'} · ` : ''}${formatearFecha(f.fecha)} · ${f.nombre || 'Siembra'}`,
          subtitulo: [nombreArea[f.area_id] ?? 'Sin área', variedad || null, f.cantidad ? `Cantidad: ${f.cantidad}` : null, limpio || null].filter(Boolean).join(' · '),
        };
      },
      {
        onEditar: esAdmin
          ? async (f) => {
              const { variedad, limpio } = separarVariedad(f.observaciones);
              const resultado = await mostrarDialogo({
                titulo: 'Editar siembra',
                textoConfirmar: 'Guardar',
                campos: [
                  { nombre: 'fecha', etiqueta: 'Fecha', tipo: 'date', valor: f.fecha },
                  { nombre: 'area_id', etiqueta: 'Área', tipo: 'select', opciones: areas, valor: f.area_id || '' },
                  { nombre: 'nombre', etiqueta: 'Nombre / referencia', tipo: 'text', valor: f.nombre || '' },
                  { nombre: 'cantidad', etiqueta: 'Cantidad sembrada', tipo: 'number', valor: f.cantidad },
                  { nombre: 'variedad', etiqueta: 'Variedad', tipo: 'select', opciones: [{ value: 'Plátano', label: 'Plátano' }, { value: 'Banano', label: 'Banano' }, { value: 'FHIA', label: 'FHIA' }], valor: variedad },
                  { nombre: 'observaciones', etiqueta: 'Observaciones', tipo: 'textarea', valor: limpio },
                ],
              });
              if (!resultado) return;
              await repos.editar('labores_siembra', f.id, {
                fecha: resultado.fecha,
                area_id: resultado.area_id || null,
                nombre: resultado.nombre || null,
                cantidad: resultado.cantidad ? Number(resultado.cantidad) : null,
                observaciones: (resultado.observaciones || '') + (resultado.variedad ? ` [Variedad: ${resultado.variedad}]` : ''),
              });
              await renderizarSiembra(contenedor, contexto);
            }
          : undefined,
        onEliminar: esAdmin
          ? async (f) => {
              await repos.eliminar('labores_siembra', f.id);
              await renderizarSiembra(contenedor, contexto);
            }
          : undefined,
      }
    ))
  );
}

function renderizarLaborConFrecuencia(tabla, tipoLabor, etiquetaAccion, camposExtra, mapearDatos, formatearResumen, valoresParaEditar) {
  return async function render(contenedor, contexto) {
    contenedor.innerHTML = '';
    const [areas, filas, dias, esAdmin, todasLasAreas, todasLasFincas] = await Promise.all([
      opcionesAreas(contexto.fincaId),
      repos.listarPorFinca(tabla, contexto.fincaId),
      obtenerFrecuenciaDias(tipoLabor),
      esAdministrador(),
      repos.listarTodos('areas'),
      repos.listarTodos('fincas'),
    ]);
    const nombreArea = Object.fromEntries(todasLasAreas.map((a) => [a.id, a.nombre]));
    const nombreFinca = Object.fromEntries(todasLasFincas.map((f) => [f.id, f.nombre]));
    const ordenadas = filas.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));

    contenedor.appendChild(
      elemento('p', { class: 'subtitulo-pantalla' }, `Frecuencia configurada: cada ${dias} días. La próxima fecha se calcula sola al guardar.`)
    );

    if (contexto.fincaId !== 'todas') {
      const form = crearFormulario({
        textoBoton: etiquetaAccion,
        campos: [
          { nombre: 'fecha', etiqueta: 'Fecha', tipo: 'date', requerido: true, valor: hoyISO() },
          { nombre: 'area_id', etiqueta: 'Área', tipo: 'select', requerido: true, opciones: areas },
          ...camposExtra,
          { nombre: 'observaciones', etiqueta: 'Observaciones', tipo: 'textarea' },
        ],
        alGuardar: async (valores) => {
          const sesion = await auth.sesionActual();
          const proximaFecha = sumarDias(valores.fecha, dias);
          await repos.crear(tabla, {
            finca_id: contexto.fincaId,
            area_id: valores.area_id || null,
            fecha: valores.fecha,
            proxima_fecha: proximaFecha,
            responsable_id: sesion?.usuario?.id ?? null,
            observaciones: valores.observaciones || null,
            ...mapearDatos(valores),
          });
          await render(contenedor, contexto);
        },
      });
      contenedor.appendChild(form);
    }

    contenedor.appendChild(elemento('h2', { class: 'titulo-pantalla', style: 'font-size:1.1rem', texto: 'Historial' }));
    contenedor.appendChild(
      listaPaginada(ordenadas, 15, (filasPagina) => listaRegistros(
        filasPagina,
        (f) => {
          const estado = estadoProximaFecha(f.proxima_fecha);
          const resumen = formatearResumen
            ? formatearResumen(f, nombreArea)
            : { titulo: formatearFecha(f.fecha), subtitulo: `Próxima: ${formatearFecha(f.proxima_fecha)}` };
          return {
            titulo: `${contexto.fincaId === 'todas' ? `${nombreFinca[f.finca_id] ?? 'Finca'} · ` : ''}${resumen.titulo}`,
            subtitulo: resumen.subtitulo,
            valor: estado?.texto,
            tono: estado?.clase === 'insignia--rojo' ? 'tono-alerta' : estado?.clase === 'insignia--ambar' ? 'tono-ambar' : 'tono-verde',
          };
        },
        {
          vacioTexto: 'Sin registros todavía.',
          onEditar: esAdmin
            ? async (f) => {
                const iniciales = valoresParaEditar ? valoresParaEditar(f) : {};
                const camposEdit = camposExtra.map((c) => ({ ...c, valor: iniciales[c.nombre] }));
                const resultado = await mostrarDialogo({
                  titulo: `Editar ${NOMBRE_LABOR[tipoLabor] || 'registro'}`,
                  textoConfirmar: 'Guardar',
                  campos: [
                    { nombre: 'fecha', etiqueta: 'Fecha', tipo: 'date', valor: f.fecha },
                    { nombre: 'area_id', etiqueta: 'Área', tipo: 'select', opciones: areas, valor: f.area_id || '' },
                    ...camposEdit,
                    { nombre: 'observaciones', etiqueta: 'Observaciones', tipo: 'textarea', valor: iniciales.observaciones ?? f.observaciones ?? '' },
                  ],
                });
                if (!resultado) return;
                const proximaFecha = sumarDias(resultado.fecha, dias);
                await repos.editar(tabla, f.id, {
                  fecha: resultado.fecha,
                  area_id: resultado.area_id || null,
                  proxima_fecha: proximaFecha,
                  observaciones: resultado.observaciones || null,
                  ...mapearDatos(resultado),
                });
                await render(contenedor, contexto);
              }
            : undefined,
          onEliminar: esAdmin
            ? async (f) => {
                await repos.eliminar(tabla, f.id);
                await render(contenedor, contexto);
              }
            : undefined,
        }
      ))
    );
  };
}

const renderizarDeshija = renderizarLaborConFrecuencia(
  'labores_deshija',
  'deshija',
  '🌱 Registrar deshija',
  [
    { nombre: 'cantidad', etiqueta: 'Cantidad', tipo: 'number', paso: '0.01' },
    { nombre: 'variedad', etiqueta: 'Variedad', tipo: 'select', opciones: [{ value: 'Plátano', label: 'Plátano' }, { value: 'Banano', label: 'Banano' }, { value: 'FHIA', label: 'FHIA' }] },
  ],
  (valores) => ({ cantidad: valores.cantidad ? Number(valores.cantidad) : null, observaciones: (valores.observaciones || '') + (valores.variedad ? ` [Variedad: ${valores.variedad}]` : '') }),
  (f, nombreArea) => {
    const { variedad, limpio } = separarVariedad(f.observaciones);
    return {
      titulo: formatearFecha(f.fecha),
      subtitulo: [nombreArea[f.area_id] ?? 'Sin área', variedad || null, f.cantidad ? `Cantidad: ${f.cantidad}` : null, limpio || null].filter(Boolean).join(' · '),
    };
  },
  (f) => {
    const { variedad, limpio } = separarVariedad(f.observaciones);
    return { cantidad: f.cantidad, variedad, observaciones: limpio };
  }
);

const renderizarDermaticida = renderizarLaborConFrecuencia(
  'labores_dermaticida',
  'dermaticida',
  '🧪 Registrar aplicación de nematicida',
  [
    { nombre: 'producto', etiqueta: 'Producto aplicado', tipo: 'text', requerido: true },
    { nombre: 'cantidad', etiqueta: 'Cantidad', tipo: 'number', paso: '0.01' },
    { nombre: 'unidad', etiqueta: 'Unidad', tipo: 'text' },
  ],
  (valores) => ({ producto: valores.producto, cantidad: valores.cantidad ? Number(valores.cantidad) : null, unidad: valores.unidad || null }),
  (f, nombreArea) => ({
    titulo: `${formatearFecha(f.fecha)} · ${f.producto || 'Nematicida'}`,
    subtitulo: `${nombreArea[f.area_id] ?? 'Área'} · Cantidad: ${f.cantidad ?? '—'}${f.unidad ? ' ' + f.unidad : ''}`,
  }),
  (f) => ({ producto: f.producto, cantidad: f.cantidad, unidad: f.unidad })
);

const renderizarFertilizacion = renderizarLaborConFrecuencia(
  'labores_fertilizacion',
  'fertilizacion',
  '🧪 Registrar fertilización',
  [
    { nombre: 'formula', etiqueta: 'Fórmula', tipo: 'text', requerido: true },
    { nombre: 'cantidad', etiqueta: 'Cantidad', tipo: 'number', paso: '0.01' },
  ],
  (valores) => ({ formula: valores.formula, cantidad: valores.cantidad ? Number(valores.cantidad) : null }),
  (f, nombreArea) => ({
    titulo: `${formatearFecha(f.fecha)} · ${f.formula || 'Fertilización'}`,
    subtitulo: `${nombreArea[f.area_id] ?? 'Área'} · Cantidad: ${f.cantidad ?? '—'}`,
  }),
  (f) => ({ formula: f.formula, cantidad: f.cantidad })
);

// Se recuerda fuera de render() porque cada ~30s, al terminar de
// sincronizar en segundo plano, app.js vuelve a llamar render() para
// refrescar los datos — sin esto, ese refresco automático regresaba
// siempre a la primera pestaña aunque el usuario estuviera en otra.
let pestanaGuardada = 'siembra';

export const laboresModulo = {
  etiqueta: 'Labores',
  async render(contenedor, contexto) {
    contenedor.innerHTML = '';
    const pestanas = elemento('div', { class: 'pestanas' });
    const zona = elemento('div');
    contenedor.appendChild(pestanas);
    contenedor.appendChild(zona);

    const tabs = [
      { clave: 'siembra', etiqueta: '🌱 Siembra', render: renderizarSiembra },
      { clave: 'deshija', etiqueta: '✂️ Deshija', render: renderizarDeshija },
      { clave: 'dermaticida', etiqueta: '🧪 Nematicida', render: renderizarDermaticida },
      { clave: 'fertilizacion', etiqueta: '🧪 Fertilización', render: renderizarFertilizacion },
    ];

    async function activar(clave) {
      pestanaGuardada = clave;
      for (const boton of pestanas.children) boton.classList.toggle('pestana--activa', boton.dataset.clave === clave);
      const tab = tabs.find((t) => t.clave === clave);
      await tab.render(zona, contexto);
    }

    for (const tab of tabs) {
      const boton = elemento('button', { type: 'button', class: 'pestana', 'data-clave': tab.clave, texto: tab.etiqueta });
      boton.addEventListener('click', () => activar(tab.clave));
      pestanas.appendChild(boton);
    }

    await activar(tabs.some((t) => t.clave === pestanaGuardada) ? pestanaGuardada : tabs[0].clave);
  },
};
