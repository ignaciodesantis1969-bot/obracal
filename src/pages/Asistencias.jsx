// src/pages/Asistencias.jsx
import { useState, useMemo } from 'react';
import { Calendar, Clock, MapPin, User, ShieldCheck, X, Download, AlertTriangle } from 'lucide-react';
import { where, orderBy, limit } from 'firebase/firestore';
import { useFirestoreCollection } from '@/hooks/useFirestoreCollection';
import { useFirestoreQuery } from '@/hooks/useFirestoreQuery';
import { aFechaISO } from '@/utils/fechas';
import toast from 'react-hot-toast'; // 🔑 IMPORTAMOS TOAST

// 🔑 La colección de asistencias crece todos los días. Por defecto se leen los
// últimos 90 días (máx. 1000 registros) para no descargar el historial completo
// en cada visita; el botón "Cargar todo" trae la colección entera.
const DIAS_VENTANA = 90;
const TOPE_ASISTENCIAS = 1000;

export default function Asistencias() {
  const [cargarTodo, setCargarTodo] = useState(false);

  const rangoPorDefecto = useMemo(() => {
    const hasta = new Date();
    const desde = new Date(hasta);
    desde.setDate(desde.getDate() - DIAS_VENTANA);

    return {
      desde: aFechaISO(desde),
      hasta: aFechaISO(hasta),
    };
  }, []);

  const asistenciasConstraints = useMemo(() => {
    if (cargarTodo) return [];

    return [
      where('timestampLocal', '>=', `${rangoPorDefecto.desde}T00:00:00`),
      where('timestampLocal', '<=', `${rangoPorDefecto.hasta}T23:59:59`),
      orderBy('timestampLocal', 'desc'),
      limit(TOPE_ASISTENCIAS),
    ];
  }, [cargarTodo, rangoPorDefecto]);

  const { data: asistencias, loading: loadingAsistencias } = useFirestoreQuery(
    'attendance_records',
    asistenciasConstraints
  );
  const { data: personal, loading: loadingPersonal } = useFirestoreCollection('personal');
  const { data: obras, loading: loadingObras } = useFirestoreCollection('obras');

  // Estados para los filtros
  const [filtroObra, setFiltroObra] = useState('');
  const [filtroEmpleado, setFiltroEmpleado] = useState('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');

  const isLoading = loadingAsistencias || loadingPersonal || loadingObras;

  // Agrupamos los registros por Empleado y por Día
  const asistenciasAgrupadas = useMemo(() => {
    if (!asistencias || !personal) return [];

    // 1. Cruzamos los datos
    let procesadas = asistencias.map(asist => {
      const empleado = personal.find(p => String(p.id) === String(asist.employeeId));
      const obra = obras?.find(o => String(o.id) === String(asist.obraId));
      
      const fechaDia = asist.timestampLocal ? asist.timestampLocal.split('T')[0] : 'sin-fecha';
      const hora = asist.timestampLocal ? new Date(asist.timestampLocal).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '---';

      return {
        ...asist,
        nombreEmpleado: empleado ? empleado.nombre : `Empleado Desconocido`,
        especialidad: empleado ? empleado.especialidad : '---',
        nombreObra: obra ? obra.nombre : `Obra Desconocida`,
        fechaDia,
        hora
      };
    });

    // 2. Aplicamos filtros
    if (filtroObra) {
      procesadas = procesadas.filter(a => String(a.obraId) === String(filtroObra));
    }
    if (filtroEmpleado) {
      procesadas = procesadas.filter(a => String(a.employeeId) === String(filtroEmpleado));
    }
    if (fechaDesde) {
      procesadas = procesadas.filter(a => a.fechaDia >= fechaDesde);
    }
    if (fechaHasta) {
      procesadas = procesadas.filter(a => a.fechaDia <= fechaHasta);
    }

    // 3. Agrupamos por "ID del Empleado + Fecha"
    const grupos = {};

    procesadas.forEach(registro => {
      const clave = `${registro.employeeId}_${registro.fechaDia}`;
      
      if (!grupos[clave]) {
        grupos[clave] = {
          id: clave,
          fechaDia: registro.fechaDia,
          nombreEmpleado: registro.nombreEmpleado,
          especialidad: registro.especialidad,
          nombreObra: registro.nombreObra,
          entrada: null,
          salida: null,
          rostroOk: registro.rostroDetectado,
          latitud: registro.latitud,
          longitud: registro.longitud
        };
      }

      if (registro.tipo === 'ENTRADA' && !grupos[clave].entrada) {
        grupos[clave].entrada = registro.hora;
      }
      if (registro.tipo === 'SALIDA') {
        grupos[clave].salida = registro.hora;
      }
    });

    // 4. Ordenamos por fecha descendente
    return Object.values(grupos).sort((a, b) => b.fechaDia.localeCompare(a.fechaDia));

  }, [asistencias, personal, obras, filtroObra, filtroEmpleado, fechaDesde, fechaHasta]);

  const formatearFechaVisual = (fechaString) => {
    if (!fechaString || fechaString === 'sin-fecha') return '---';
    const [year, month, day] = fechaString.split('-');
    return `${day}/${month}/${year}`;
  };

  const limpiarFiltros = () => {
    setFiltroObra('');
    setFiltroEmpleado('');
    setFechaDesde('');
    setFechaHasta('');
  };

  // 🔑 FUNCIÓN PARA EXPORTAR A EXCEL MEJORADA
  const exportarAExcel = async () => {
    if (asistenciasAgrupadas.length === 0) {
      toast.error("No hay datos para exportar con los filtros actuales.");
      return;
    }
    
    const toastId = toast.loading('Generando Excel...');
    try {
      // 🔑 Carga diferida: xlsx (~600 kB) solo se descarga al exportar.
      const XLSX = await import('xlsx');

      // 1. Preparamos los datos con las columnas que queremos en el Excel
      const datosParaExcel = asistenciasAgrupadas.map(asist => ({
        'Fecha': formatearFechaVisual(asist.fechaDia),
        'Empleado': asist.nombreEmpleado,
        'Especialidad': asist.especialidad,
        'Obra': asist.nombreObra,
        'Hora Entrada': asist.entrada || '-',
        'Hora Salida': asist.salida || '-',
        'Verificación Facial': asist.rostroOk ? 'OK' : 'Manual',
      }));

      // 2. Creamos la hoja de cálculo
      const hoja = XLSX.utils.json_to_sheet(datosParaExcel);

      // 3. Ajustamos el ancho de las columnas para que se lea bien
      hoja['!cols'] = [
        { wch: 12 }, // Fecha
        { wch: 30 }, // Empleado
        { wch: 20 }, // Especialidad
        { wch: 30 }, // Obra
        { wch: 15 }, // Entrada
        { wch: 15 }, // Salida
        { wch: 20 }, // Verificación
      ];

      // 4. Creamos el libro de trabajo y lo descargamos
      const libro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(libro, hoja, 'Asistencias');
      XLSX.writeFile(libro, `Asistencias_${new Date().toISOString().split('T')[0]}.xlsx`);
      
      toast.success('¡Excel exportado correctamente!', { id: toastId });
    } catch (err) {
      console.error("Error al exportar Excel:", err);
      toast.error("Error al generar el Excel: " + (err.message || ''), { id: toastId });
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Encabezado con botón de exportar */}
      <div className="bg-white p-6 rounded-2xl border border-slate-300 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <Clock className="w-6 h-6 text-amber-500" /> Control de Asistencias
          </h1>
          <p className="text-slate-500 text-sm mt-1">Registros agrupados por día</p>
        </div>
        
        <button
          onClick={exportarAExcel}
          disabled={asistenciasAgrupadas.length === 0}
          className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg font-medium text-sm transition-colors shadow-sm"
        >
          <Download className="w-4 h-4" /> Exportar a Excel
        </button>
      </div>

      {/* Aviso de ventana de datos (la colección se lee por rango de fechas) */}
      {!cargarTodo && (
        <div className="bg-amber-50 border border-amber-300 px-4 py-3 rounded-xl text-xs text-amber-900 font-medium flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Mostrando los últimos {DIAS_VENTANA} días (hasta{' '}
              {TOPE_ASISTENCIAS.toLocaleString('es-AR')} registros).
              {asistencias?.length >= TOPE_ASISTENCIAS && ' Se alcanzó el límite del período.'}
              {' '}Para ver el historial completo, presioná &quot;Cargar todo&quot;.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setCargarTodo(true)}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold cursor-pointer transition-colors shrink-0"
          >
            Cargar todo
          </button>
        </div>
      )}

      {/* Barra de Filtros */}
      <div className="bg-white p-4 rounded-xl border border-slate-300 shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
          
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Obra</label>
            <select
              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              value={filtroObra}
              onChange={(e) => setFiltroObra(e.target.value)}
            >
              <option value="">Todas</option>
              {obras?.map(obra => (
                <option key={obra.id} value={obra.id}>{obra.nombre}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Empleado</label>
            <select
              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              value={filtroEmpleado}
              onChange={(e) => setFiltroEmpleado(e.target.value)}
            >
              <option value="">Todos</option>
              {personal?.filter(p => p.estado === 'activo' || p.estado === 'Activo').map(p => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Desde</label>
            <input
              type="date"
              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              value={fechaDesde}
              onChange={(e) => setFechaDesde(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Hasta</label>
            <input
              type="date"
              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-amber-500"
              value={fechaHasta}
              onChange={(e) => setFechaHasta(e.target.value)}
            />
          </div>

          <div>
            <button
              onClick={limpiarFiltros}
              className={`w-full px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 h-[38px] ${
                (filtroObra || filtroEmpleado || fechaDesde || fechaHasta) 
                  ? 'bg-slate-800 text-white hover:bg-slate-700' 
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }`}
              disabled={!(filtroObra || filtroEmpleado || fechaDesde || fechaHasta)}
            >
              <X className="w-4 h-4" /> Limpiar Filtros
            </button>
          </div>

        </div>
      </div>

      {/* Tabla de Datos */}
      <div className="bg-white border border-slate-300 rounded-xl shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[900px]">
            <thead>
              <tr className="bg-slate-50 text-xs font-semibold text-slate-600 uppercase tracking-wider border-b border-slate-300">
                <th className="px-6 py-4">Fecha</th>
                <th className="px-6 py-4">Empleado</th>
                <th className="px-6 py-4">Obra</th>
                <th className="px-6 py-4 text-center">Entrada</th>
                <th className="px-6 py-4 text-center">Salida</th>
                <th className="px-6 py-4">Ubicación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {isLoading ? (
                <tr>
                  <td colSpan="6" className="px-6 py-12 text-center text-slate-500">Cargando asistencias...</td>
                </tr>
              ) : asistenciasAgrupadas.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-6 py-12 text-center text-slate-500 text-sm">No se encontraron registros con los filtros aplicados.</td>
                </tr>
              ) : (
                asistenciasAgrupadas.map((asist) => (
                  <tr key={asist.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-slate-800">
                      <span className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-slate-400" />
                        {formatearFechaVisual(asist.fechaDia)}
                      </span>
                    </td>
                    
                    <td className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="font-bold text-slate-900 text-sm flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-amber-500" />
                          {asist.nombreEmpleado}
                        </span>
                        <span className="text-xs text-slate-500">{asist.especialidad}</span>
                      </div>
                    </td>
                    
                    <td className="px-6 py-4 text-sm text-slate-700">
                      {asist.nombreObra}
                    </td>
                    
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      {asist.entrada ? (
                        <span className="inline-flex px-3 py-1 rounded-md bg-emerald-100 text-emerald-800 font-bold text-sm">
                          {asist.entrada}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-xs">-</span>
                      )}
                    </td>
                    
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      {asist.salida ? (
                        <span className="inline-flex px-3 py-1 rounded-md bg-rose-100 text-rose-800 font-bold text-sm">
                          {asist.salida}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-xs">-</span>
                      )}
                    </td>
                    
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600">
                      <div className="flex flex-col gap-1">
                        {asist.rostroOk && (
                           <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-600">
                             <ShieldCheck className="w-3 h-3" /> Facial OK
                           </span>
                        )}
                        <a 
                          href={`https://maps.google.com/?q=${asist.latitud},${asist.longitud}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 text-blue-600 hover:underline text-xs"
                        >
                          <MapPin className="w-3 h-3" /> Ver Mapa
                        </a>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}