// src/pages/Compras.jsx
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { Plus, Calendar, Mail } from 'lucide-react';
import { useFirestoreCollection } from '@/hooks/useFirestoreCollection';
import { crearDoc, actualizarDoc, eliminarDoc } from '@/lib/firestoreHelpers';
import { GOOGLE_SCRIPT_URL } from '@/api';
import BuscadorSelect from '@/components/BuscadorSelect';
import { useAuth } from '@/hooks/useAuth';
import { auth, db } from '@/firebase';
import { useFirestoreQuery } from '@/hooks/useFirestoreQuery';
import { collection, doc, getDocs, limit, orderBy, query, runTransaction, startAfter, where } from 'firebase/firestore';
import toast from 'react-hot-toast';

// Servicios
import { buscarMejorMatch, mapearTipoComprobante, subirArchivoADrive, procesarFacturaConAI, calcularTotalFactura, parseImporteFactura } from '@/services/comprasService';

// Componentes
import ModalFactura from '@/components/compras/ModalFactura';
import ModalOrdenCompra from '@/components/compras/ModalOrdenCompra';
import ModalSubirFactura from '@/components/compras/ModalSubirFactura';
import ModalEnviarContador from '@/components/compras/ModalEnviarContador';
import TablaFacturas from '@/components/compras/TablaFacturas';
import TablaOrdenesCompra from '@/components/compras/TablaOrdenesCompra';
import EstadoCuentaCentrosGenerales from '@/components/compras/EstadoCuentaCentrosGenerales';

const esACompletar = (valor) => /\ba completar\b/i.test(String(valor || ''));

const normalizarEstadoPago = (raw) => {
  const s = String(raw || '').trim();
  return s || 'pendiente';
};

const esCentroGeneralTipo = (tipo) =>
  tipo === 'Gastos Directos' || tipo === 'Gasto Corriente' || tipo === 'Gasto Extra';

const normalizarTextoFactura = (valor) => String(valor || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '');

const normalizarProveedorFactura = (valor) => normalizarTextoFactura(valor)
  .replace(/(sociedadanonima|sociedadderesponsabilidadlimitada|sau|srl|sa)$/i, '');

const estadosFacturaExistente = new Set(['pendiente', 'pagado', 'contabilizado']);

const obtenerClaveFactura = (factura) => {
  const numeroOriginal = String(factura?.n_factura || factura?.numero_comp || factura?.numero_factura || '');
  const numero = numeroOriginal.replace(/\D/g, '');
  if (!numero) return '';
  const cuit = String(factura?.cuit || factura?.CUIT || '').replace(/\D/g, '');
  // La recepción por mail identifica duplicados por CUIT y número del comprobante.
  // Usar la misma clave evita borrar/ocultar pendientes por coincidencias de nombre,
  // tipo o año que no representan el mismo emisor.
  if (cuit.length === 11) return `cuit|${cuit}|${numero}`;
  const proveedor = normalizarProveedorFactura(factura?.proveedor) || String(factura?.proveedor_id || '').trim();
  const tipo = normalizarTextoFactura(factura?.comprobante_tipo || factura?.tipo_comprobante || 'Factura A');
  const fecha = String(factura?.fecha || '');
  const anio = fecha.match(/(?:^|\/)(20\d{2})(?:$|[-/])/)
    ? fecha.match(/(?:^|\/)(20\d{2})(?:$|[-/])/)[1]
    : '';
  return [proveedor, tipo, numero, anio].join('|');
};

const obtenerIdentificadorComprobante = (factura) => {
  const nroOriginal = String(factura?.n_factura || factura?.numero_comp || '').trim();
  const partes = nroOriginal.split(/[-/]/).map((parte) => parte.replace(/\D/g, '')).filter(Boolean);
  let puntoVenta = String(factura?.punto_venta || '').replace(/\D/g, '');
  let numero = '';

  if (partes.length >= 2) {
    puntoVenta = puntoVenta || partes[0];
    numero = partes.slice(1).join('');
  } else {
    numero = nroOriginal.replace(/\D/g, '');
    if (!puntoVenta && numero.length >= 10) {
      puntoVenta = numero.slice(0, 4);
      numero = numero.slice(4);
    }
  }

  const pvNormalizado = puntoVenta ? puntoVenta.padStart(4, '0') : '';
  const numeroNormalizado = numero.replace(/^0+/, '') || (numero ? '0' : '');
  return `${normalizarTextoFactura(factura?.comprobante_tipo)}|${pvNormalizado}|${numeroNormalizado}`;
};

export default function Compras() {
  const { data: ordenesCompra } = useFirestoreCollection('ordenes_compra');
  const { data: proveedores } = useFirestoreCollection('proveedores');
  const { data: obras } = useFirestoreCollection('obras');
  const { data: presupuestos } = useFirestoreCollection('presupuestos');
  const { data: contratosList } = useFirestoreCollection('contratos');

  const { user } = useAuth();
  const nombreUsuarioLogueado = user?.nombre || user?.displayName || (user?.email ? user.email.split('@')[0] : '');

  const [activeTab, setActiveTab] = useState('facturas');
  const [cargarTodoFacturas, setCargarTodoFacturas] = useState(false);
  const [cargandoTodoFacturas, setCargandoTodoFacturas] = useState(false);
  const [cantidadCargadaFacturas, setCantidadCargadaFacturas] = useState(0);
  const [facturasHistoricas, setFacturasHistoricas] = useState([]);

  // 🔑 FILTROS INDEPENDIENTES PARA FACTURAS
  const [filtroProveedor, setFiltroProveedor] = useState('');
  const [filtroDocumento, setFiltroDocumento] = useState('');
  const [filtroFechaDesde, setFiltroFechaDesde] = useState('');
  const [filtroFechaHasta, setFiltroFechaHasta] = useState('');
  const [filtroEstadoPago, setFiltroEstadoPago] = useState('');

  // 🔑 FILTROS INDEPENDIENTES PARA ÓRDENES DE COMPRA
  const [filtroProveedorOc, setFiltroProveedorOc] = useState('');
  const [filtroFechaDesdeOc, setFiltroFechaDesdeOc] = useState('');
  const [filtroFechaHastaOc, setFiltroFechaHastaOc] = useState('');
  const [filtroEstadoOc, setFiltroEstadoOc] = useState('');

  const [optimisticFacturas, setOptimisticFacturas] = useState([]);
  const [deletedFacturas, setDeletedFacturas] = useState([]);
  const [optimisticOcs, setOptimisticOcs] = useState([]);
  const [deletedOcs, setDeletedOcs] = useState([]);
  const [facturasFiltradas, setFacturasFiltradas] = useState([]);
  const [filtrandoFacturas, setFiltrandoFacturas] = useState(false);

  // Lote específico para envío al contador desde Estado de Cuenta de Centros Generales
  const [loteContadorPersonalizado, setLoteContadorPersonalizado] = useState(null);

  // Estados de Modales
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isFacturaModalOpen, setIsFacturaModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [isAsignandoFactura, setIsAsignandoFactura] = useState(false);
  const [isOcModalOpen, setIsOcModalOpen] = useState(false);
  const [editingOcId, setEditingOcId] = useState(null);
  const [isEnviarContadorModalOpen, setIsEnviarContadorModalOpen] = useState(false);

  const [emailContador, setEmailContador] = useState('');
  const [enviandoFacturas, setEnviandoFacturas] = useState(false);
  const [localLoading, setLocalLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const duplicadosMailEnProceso = useRef(new Set());
  const [generandoPdfOcId, setGenerandoPdfOcId] = useState(null);

  const [candidatosProveedor, setCandidatosProveedor] = useState([]);
  const [nombreProveedorOCR, setNombreProveedorOCR] = useState('');

  const [formData, setFormData] = useState({
    codigo: 'FAC-0001',
    comprobante_tipo: 'Factura A',
    punto_venta: '',
    n_factura: '',
    proveedor_id: '',
    proveedor: '',
    obra_id: '',
    presupuesto_id: '',
    contrato_id: '',
    tipo_gasto: 'Presupuesto',
    rubro_imputacion: '',
    tipo_insumo: 'Material',
    detalle_gasto: '',
    subcuenta_extra: '',
    subcuenta_directa: '',
    subcuenta_corriente: '',
    fecha: new Date().toISOString().split('T')[0],
    vencimiento: '',
    estado_pago: 'pendiente',
    subtotal: 0,
    iva_21: 0,
    iva_10_5: 0,
    persp_iibb_bs_as: 0,
    persp_iibb_caba: 0,
    otros_impuestos: 0,
    total: 0,
    archivo_url: '',
    comprobante_anula: '',
    remitente: '',
    notificado_proveedor: false,
  });

  const [formDataOc, setFormDataOc] = useState({
    codigo: 'OC-0001',
    proveedor_id: '',
    obra_id: '',
    fecha: new Date().toISOString().split('T')[0],
    fecha_entrega: '',
    estado: 'pendiente',
    subtotal: 0,
    iva_21: 0,
    total: 0,
    condiciones_pago: '',
    plazo_entrega: '',
    lugar_entrega: '',
    observaciones: '',
    firma_sice: '',
    firma_proveedor: '',
    insumos_oc: [{ id: Date.now(), descripcion: '', cantidad: 1, unidad: 'unidad', p_unitario: 0, total: 0 }],
  });

  const obtenerIdReal = useCallback((obj) => String(obj?.id || obj?.ID || obj?.Id || obj?.codigo || ''), []);

  const buscarValorEnObjeto = useCallback((obj, keys) => {
    if (!obj || typeof obj !== 'object') return '';
    const normalizar = (str) =>
      String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]/g, '');
    const objKeys = Object.keys(obj);

    for (const key of keys) {
      if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
      const keyNorm = normalizar(key);
      const realKey = objKeys.find((k) => normalizar(k) === keyNorm);
      if (realKey && obj[realKey] !== undefined && obj[realKey] !== null && obj[realKey] !== '') return obj[realKey];
    }

    for (const key of keys) {
      const keyNorm = normalizar(key);
      const realKey = objKeys.find((k) => normalizar(k).includes(keyNorm) || keyNorm.includes(normalizar(k)));
      if (realKey && obj[realKey] !== undefined && obj[realKey] !== null && obj[realKey] !== '') return obj[realKey];
    }

    return '';
  }, []);

  const facturasBaseConstraints = useMemo(() => {
    const c = [];
    if (filtroFechaDesde) c.push(where('fecha', '>=', filtroFechaDesde));
    if (filtroFechaHasta) c.push(where('fecha', '<=', filtroFechaHasta));
    c.push(orderBy('fecha', 'desc'));
    return c;
  }, [filtroFechaDesde, filtroFechaHasta]);

  const facturasConstraints = useMemo(() => [
    ...facturasBaseConstraints,
    limit(filtroFechaDesde || filtroFechaHasta ? 500 : 100),
  ], [facturasBaseConstraints, filtroFechaDesde, filtroFechaHasta]);

  const { data: facturas } = useFirestoreQuery('facturas_compras', facturasConstraints);

  useEffect(() => {
    setFacturasHistoricas([]);
    setCargarTodoFacturas(false);
    setCantidadCargadaFacturas(0);
  }, [filtroFechaDesde, filtroFechaHasta, filtroEstadoPago]);

  const handleCargarTodoFacturas = async () => {
    if (cargandoTodoFacturas || cargarTodoFacturas) return;
    setCargandoTodoFacturas(true);
    try {
      const lote = 500;
      const todas = [];

      // Cuando el filtro es solo por estado, pedimos ese subconjunto a Firestore
      // para no descargar y procesar toda la colección en el navegador.
      const filtrarEstadoEnFirestore = filtroEstadoPago.toLowerCase() === 'a asignar' && !filtroFechaDesde && !filtroFechaHasta;
      const valoresEstado = filtrarEstadoEnFirestore
        ? ['a asignar', 'A asignar']
        : [null];

      for (const valorEstado of valoresEstado) {
        let ultimoDoc = null;
        let continuar = true;

        while (continuar) {
          const constraints = valorEstado
            ? [where('estado_pago', '==', valorEstado)]
            : [...facturasBaseConstraints];
          if (ultimoDoc) constraints.push(startAfter(ultimoDoc));
          constraints.push(limit(lote));
          const snapshot = await getDocs(query(collection(db, 'facturas_compras'), ...constraints));
          const documentos = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          const documentosDelEstado = filtroEstadoPago
            ? documentos.filter((factura) => String(buscarValorEnObjeto(factura, ['estado_pago']) || 'pendiente').toLowerCase().trim() === filtroEstadoPago.toLowerCase())
            : documentos;
          todas.push(...documentosDelEstado);
          setCantidadCargadaFacturas((cantidad) => cantidad + snapshot.docs.length);
          continuar = snapshot.docs.length === lote;
          ultimoDoc = snapshot.docs.at(-1) || null;
        }
      }

      if (filtrarEstadoEnFirestore) {
        todas.sort((a, b) => String(buscarValorEnObjeto(b, ['fecha']) || '').localeCompare(String(buscarValorEnObjeto(a, ['fecha']) || '')));
      }
      setFacturasHistoricas(todas);
      setCargarTodoFacturas(true);
    } catch (error) {
      console.error('Error al cargar todas las facturas de compras:', error);
      toast.error('No se pudieron cargar todas las facturas. Probá de nuevo.');
    } finally {
      setCargandoTodoFacturas(false);
    }
  };

  const facturasRender = useMemo(() => {
    const idsBorrados = deletedFacturas.map(String);
    const optimistasValidas = optimisticFacturas.filter((o) => !idsBorrados.includes(obtenerIdReal(o)));
    const idsOptimistas = optimistasValidas.map((o) => obtenerIdReal(o));
    const fuentesReales = [...(facturas || []), ...facturasHistoricas];
    const unicasPorId = new Map();
    fuentesReales.forEach((factura) => {
      const id = obtenerIdReal(factura);
      if (!id || !unicasPorId.has(id)) unicasPorId.set(id || `sin-id-${unicasPorId.size}`, factura);
    });
    const realesValidas = [...unicasPorId.values()].filter((f) => {
      const id = obtenerIdReal(f);
      return !idsBorrados.includes(id) && !idsOptimistas.includes(id);
    });
    return [...optimistasValidas, ...realesValidas];
  }, [facturas, facturasHistoricas, optimisticFacturas, deletedFacturas, obtenerIdReal]);

  useEffect(() => {
    const estadosAsignados = new Map();
    facturasRender.forEach((factura) => {
      const estado = String(buscarValorEnObjeto(factura, ['estado_pago']) || 'pendiente').trim().toLowerCase();
      const clave = obtenerClaveFactura(factura);
      const id = obtenerIdReal(factura);
      if (estadosFacturaExistente.has(estado) && clave && id) {
        if (!estadosAsignados.has(clave)) estadosAsignados.set(clave, new Set());
        estadosAsignados.get(clave).add(id);
      }
    });

    const pendientesDuplicados = facturasRender.filter((factura) => {
      const estado = String(buscarValorEnObjeto(factura, ['estado_pago']) || '').trim().toLowerCase();
      const clave = obtenerClaveFactura(factura);
      const idsAsignados = estadosAsignados.get(clave);
      return estado === 'a asignar' && clave &&
        idsAsignados && [...idsAsignados].some((id) => id !== obtenerIdReal(factura));
    });

    pendientesDuplicados.forEach((pendiente) => {
      const id = obtenerIdReal(pendiente);
      if (!id || duplicadosMailEnProceso.current.has(id)) return;
      duplicadosMailEnProceso.current.add(id);

      runTransaction(db, async (transaction) => {
        const referencia = doc(db, 'facturas_compras', id);
        const snapshot = await transaction.get(referencia);
        if (!snapshot.exists()) return false;
        const actual = snapshot.data();
        const estadoActual = String(actual.estado_pago || '').trim().toLowerCase();
        if (estadoActual !== 'a asignar' || obtenerClaveFactura(actual) !== obtenerClaveFactura(pendiente)) {
          return false;
        }
        transaction.delete(referencia);
        return true;
      }).then((eliminado) => {
        if (!eliminado) return;
        setDeletedFacturas((prev) => [...new Set([...prev, id])]);
        setFacturasHistoricas((prev) => prev.filter((factura) => obtenerIdReal(factura) !== id));
        setOptimisticFacturas((prev) => prev.filter((factura) => obtenerIdReal(factura) !== id));
        toast.success(`Se eliminó de Firestore la factura repetida ${pendiente.n_factura || ''}.`);
      }).catch((error) => {
        console.error('No se pudo eliminar la factura de mail duplicada:', error);
        toast.error(`Se detectó una factura de mail repetida, pero no se pudo borrar: ${error.message || 'error desconocido'}`);
      }).finally(() => {
        duplicadosMailEnProceso.current.delete(id);
      });
    });
  }, [facturasRender, buscarValorEnObjeto, obtenerIdReal]);

  const ordenesRender = useMemo(() => {
    const idsBorrados = deletedOcs.map(String);
    const optimistasValidas = optimisticOcs.filter((o) => !idsBorrados.includes(obtenerIdReal(o)));
    const idsOptimistas = optimistasValidas.map((o) => obtenerIdReal(o));
    const realesValidas = (ordenesCompra || []).filter((oc) => {
      const id = obtenerIdReal(oc);
      return !idsBorrados.includes(id) && !idsOptimistas.includes(id);
    });
    return [...optimistasValidas, ...realesValidas];
  }, [ordenesCompra, optimisticOcs, deletedOcs, obtenerIdReal]);

  const subcuentasExtraDisponibles = useMemo(() => {
    const setSubs = new Set();
    (facturasRender || []).forEach((f) => {
      const val = String(buscarValorEnObjeto(f, ['subcuenta_extra', 'Subcuenta_extra']) || '').trim();
      if (val && !esACompletar(val)) setSubs.add(val);
    });
    return Array.from(setSubs).sort((a, b) => a.localeCompare(b, 'es'));
  }, [facturasRender, buscarValorEnObjeto]);

  const subcuentasDirectasDisponibles = useMemo(() => {
    const setSubs = new Set();
    (facturasRender || []).forEach((f) => {
      const val = String(buscarValorEnObjeto(f, ['subcuenta_directa', 'Subcuenta_directa']) || '').trim();
      if (val && !esACompletar(val)) setSubs.add(val);
    });
    return Array.from(setSubs).sort((a, b) => a.localeCompare(b, 'es'));
  }, [facturasRender, buscarValorEnObjeto]);

  const subcuentasCorrientesDisponibles = useMemo(() => {
    const setSubs = new Set();
    (facturasRender || []).forEach((f) => {
      const val = String(buscarValorEnObjeto(f, ['subcuenta_corriente', 'Subcuenta_corriente']) || '').trim();
      if (val && !esACompletar(val)) setSubs.add(val);
    });
    return Array.from(setSubs).sort((a, b) => a.localeCompare(b, 'es'));
  }, [facturasRender, buscarValorEnObjeto]);

  const extraerArrayDatos = useCallback((fuente) => {
    if (Array.isArray(fuente)) return fuente;
    if (fuente && typeof fuente === 'object') {
      if (Array.isArray(fuente.data)) return fuente.data;
      if (Array.isArray(fuente.items)) return fuente.items;
      if (Array.isArray(fuente.result)) return fuente.result;
      if (Array.isArray(fuente.contratos_mantenimiento)) return fuente.contratos_mantenimiento;
      if (Array.isArray(fuente.contratosMantenimiento)) return fuente.contratosMantenimiento;
      const posibleArray = Object.values(fuente).find((val) => Array.isArray(val));
      if (posibleArray) return posibleArray;
    }
    return [];
  }, []);

  const presupuestosAprobados = useMemo(
    () =>
      (presupuestos || []).filter((pr) => {
        const est = String(buscarValorEnObjeto(pr, ['estado', 'Estado', 'ESTADO']) || '').toLowerCase();
        return !est || est.includes('aprobad') || est.includes('aprobado');
      }),
    [presupuestos, buscarValorEnObjeto]
  );

  const listaPresupuestosFinal = presupuestosAprobados.length > 0 ? presupuestosAprobados : presupuestos || [];

  const contratosListFinal = useMemo(() => {
    const todos = extraerArrayDatos(contratosList);
    const unicosMap = new Map();
    todos.forEach((item, index) => {
      if (!item) return;
      const key = String(buscarValorEnObjeto(item, ['id', 'ID', 'codigo', 'Codigo', 'contrato_id', 'nro_contrato']) || index);
      if (!unicosMap.has(key)) unicosMap.set(key, item);
    });
    return Array.from(unicosMap.values());
  }, [contratosList, extraerArrayDatos, buscarValorEnObjeto]);

  const listaContratosFinal = useMemo(() => {
    if (!contratosListFinal || contratosListFinal.length === 0) return [];
    const filtrados = contratosListFinal.filter((c) => {
      const est = String(buscarValorEnObjeto(c, ['estado', 'Estado', 'ESTADO', 'status']) || '').toLowerCase();
      return (
        !est ||
        est.includes('aprobad') ||
        est.includes('aprobado') ||
        est.includes('vigente') ||
        est.includes('activo') ||
        est.includes('en curso')
      );
    });
    return filtrados.length > 0 ? filtrados : contratosListFinal;
  }, [contratosListFinal, buscarValorEnObjeto]);

  const presupuestoSeleccionadoObj = useMemo(() => {
    if (!formData.presupuesto_id) return null;
    return (presupuestos || []).find(
      (pr) => String(buscarValorEnObjeto(pr, ['id', 'ID', 'Id'])).trim() === String(formData.presupuesto_id).trim()
    );
  }, [presupuestos, formData.presupuesto_id, buscarValorEnObjeto]);

  const { rubrosDelPresupuesto, gastosGeneralesDelPresupuesto } = useMemo(() => {
    let rubrosArr = [];
    let gastosGenerales = [];
    if (presupuestoSeleccionadoObj) {
      const rawItemsDetalle = buscarValorEnObjeto(presupuestoSeleccionadoObj, ['items_detalle', 'Items_detalle', 'items', 'detalle']);
      try {
        let parsedData = rawItemsDetalle;
        if (typeof rawItemsDetalle === 'string') parsedData = JSON.parse(rawItemsDetalle);
        if (parsedData && Array.isArray(parsedData.rubros)) {
          rubrosArr = parsedData.rubros.map((r) => r.nombre || r.rubro || r.Rubro).filter(Boolean);
        } else if (Array.isArray(parsedData)) {
          rubrosArr = parsedData.map((r) => r.nombre || r.rubro || r.Rubro).filter(Boolean);
        }

        let rawGG = buscarValorEnObjeto(presupuestoSeleccionadoObj, [
          'gastos_generales_insumos',
          'Gastos_generales_insumos',
          'gastos_generales',
          'Gastos_generales',
        ]);
        if (!rawGG && parsedData && typeof parsedData === 'object') {
          rawGG =
            parsedData.gastos_generales_insumos ||
            parsedData.gastos_generales ||
            (parsedData.comercial && (parsedData.comercial.gastos_generales_insumos || parsedData.comercial.gastos_generales));
        }

        let comercialObj = buscarValorEnObjeto(presupuestoSeleccionadoObj, ['comercial', 'Comercial']);
        if (typeof comercialObj === 'string') {
          try {
            comercialObj = JSON.parse(comercialObj);
          } catch (e) {
            /* noop */
          }
        }
        if (!rawGG && comercialObj && typeof comercialObj === 'object') {
          rawGG = comercialObj.gastos_generales_insumos || comercialObj.gastos_generales;
        }

        if (typeof rawGG === 'string') {
          try {
            rawGG = JSON.parse(rawGG);
          } catch (e) {
            /* noop */
          }
        }
        if (Array.isArray(rawGG)) {
          gastosGenerales = rawGG.map((item) => item.concepto || item.nombre || item.descripcion).filter(Boolean);
        }
      } catch (e) {
        console.error('Error parse presupuesto:', e);
      }
    }
    return { rubrosDelPresupuesto: rubrosArr, gastosGeneralesDelPresupuesto: gastosGenerales };
  }, [presupuestoSeleccionadoObj, buscarValorEnObjeto]);

  const opcionesProveedores = useMemo(
    () =>
      (proveedores || []).map((p) => ({
        id: buscarValorEnObjeto(p, ['id', 'ID']),
        label: buscarValorEnObjeto(p, ['razon_social', 'nombre', 'Razon_social']) || 'Sin nombre',
      })),
    [proveedores, buscarValorEnObjeto]
  );

  const formatearFechaDisplay = useCallback((fechaStr) => {
    if (!fechaStr) return '---';
    let valorFecha = fechaStr;
    if (valorFecha && typeof valorFecha.toDate === 'function') valorFecha = valorFecha.toDate();
    else if (valorFecha && typeof valorFecha === 'object' && (valorFecha.seconds != null || valorFecha._seconds != null)) {
      valorFecha = new Date(Number(valorFecha.seconds ?? valorFecha._seconds) * 1000);
    }
    if (valorFecha instanceof Date) {
      if (Number.isNaN(valorFecha.getTime())) return '---';
      return `${String(valorFecha.getDate()).padStart(2, '0')}/${String(valorFecha.getMonth() + 1).padStart(2, '0')}/${valorFecha.getFullYear()}`;
    }
    if (typeof valorFecha !== 'string' && typeof valorFecha !== 'number') return '---';
    const str = String(valorFecha).split('T')[0];
    const partes = str.split('-');
    if (partes.length === 3) return `${partes[2]}/${partes[1]}/${partes[0]}`;
    return str;
  }, []);

  const formatearFechaParaInput = useCallback((fechaStr) => {
    if (!fechaStr) return '';
    let valorFecha = fechaStr;
    if (valorFecha && typeof valorFecha.toDate === 'function') valorFecha = valorFecha.toDate();
    else if (valorFecha && typeof valorFecha === 'object' && (valorFecha.seconds != null || valorFecha._seconds != null)) {
      valorFecha = new Date(Number(valorFecha.seconds ?? valorFecha._seconds) * 1000);
    }
    if (valorFecha instanceof Date) {
      if (Number.isNaN(valorFecha.getTime())) return '';
      return `${valorFecha.getFullYear()}-${String(valorFecha.getMonth() + 1).padStart(2, '0')}-${String(valorFecha.getDate()).padStart(2, '0')}`;
    }
    if (typeof valorFecha !== 'string' && typeof valorFecha !== 'number') return '';
    const str = String(valorFecha).trim().split('T')[0];
    if (str.includes('/')) {
      const partes = str.split('/');
      if (partes.length === 3) return `${partes[2]}-${partes[1].padStart(2, '0')}-${partes[0].padStart(2, '0')}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    return str;
  }, []);

  const generarSiguienteCodigoFactura = () => {
    const todas = [...(facturas || []), ...optimisticFacturas];
    if (todas.length === 0) return 'FAC-0001';
    const maxNum = todas.reduce((max, f) => {
      const match = (buscarValorEnObjeto(f, ['codigo', 'Codigo', 'CODIGO']) || '').match(/FAC-(\d+)/i);
      return match ? Math.max(max, parseInt(match[1], 10)) : max;
    }, 0);
    return `FAC-${String(maxNum + 1).padStart(4, '0')}`;
  };

  const generarSiguienteCodigoOc = () => {
    const todas = [...(ordenesCompra || []), ...optimisticOcs];
    if (todas.length === 0) return 'OC-0001';
    const maxNum = todas.reduce((max, oc) => {
      const match = (buscarValorEnObjeto(oc, ['codigo', 'Codigo', 'CODIGO']) || '').match(/OC-(\d+)/i);
      return match ? Math.max(max, parseInt(match[1], 10)) : max;
    }, 0);
    return `OC-${String(maxNum + 1).padStart(4, '0')}`;
  };

  useEffect(() => {
    let cancelado = false;
    let temporizador;
    const unicosMap = new Map();
    const tamanoBloque = 300;
    const pagoFiltro = filtroEstadoPago.toLowerCase();
    const idDocumento = filtroDocumento.startsWith('PRES-')
      ? ['presupuesto_id', filtroDocumento.replace('PRES-', '').trim()]
      : filtroDocumento.startsWith('CONT-')
        ? ['contrato_id', filtroDocumento.replace('CONT-', '').trim()]
        : null;

    setFiltrandoFacturas(true);

    // Una factura puede conservar otro documento huérfano en "a asignar".
    // Si existe en pendiente, pagado o contabilizado, el pendiente duplicado se elimina.
    const clavesYaAsignadas = new Set(
      facturasRender
        .filter((factura) => estadosFacturaExistente.has(String(buscarValorEnObjeto(factura, ['estado_pago']) || '').trim().toLowerCase()))
        .map(obtenerClaveFactura)
        .filter(Boolean)
    );

    const procesarBloque = (inicio) => {
      if (cancelado) return;
      const fin = Math.min(inicio + tamanoBloque, facturasRender.length);

      for (let idx = inicio; idx < fin; idx += 1) {
        const f = facturasRender[idx];
        const estadoActual = String(buscarValorEnObjeto(f, ['estado_pago']) || 'pendiente').trim().toLowerCase();
        const claveFactura = obtenerClaveFactura(f);
        if (
          estadoActual === 'a asignar' &&
          claveFactura &&
          clavesYaAsignadas.has(claveFactura)
        ) continue;
        const provId = buscarValorEnObjeto(f, ['proveedor_id']);
        if (filtroProveedor && String(provId) !== String(filtroProveedor)) continue;

        const fFecha = buscarValorEnObjeto(f, ['fecha']);
        if (filtroFechaDesde && fFecha && fFecha < filtroFechaDesde) continue;
        if (filtroFechaHasta && fFecha && fFecha > filtroFechaHasta) continue;

        if (idDocumento && String(buscarValorEnObjeto(f, [idDocumento[0]])).trim() !== idDocumento[1]) continue;
        if (pagoFiltro && estadoActual !== pagoFiltro) continue;

        const nroFact = buscarValorEnObjeto(f, ['n_factura']);
        const totalFact = buscarValorEnObjeto(f, ['total']);
        const idFact = obtenerIdReal(f);
        const tieneNumeroFactura = nroFact && !esACompletar(nroFact);
        const proveedorKey = String(provId || normalizarProveedorFactura(buscarValorEnObjeto(f, ['proveedor'])));
        const key = tieneNumeroFactura ? `${proveedorKey}-${nroFact}-${totalFact}` : idFact || `key-${idx}`;
        const existente = unicosMap.get(key);
        const aMillis = (valor) => {
          if (!valor) return 0;
          if (typeof valor.toMillis === 'function') return valor.toMillis();
          if (typeof valor.toDate === 'function') return valor.toDate().getTime();
          if (typeof valor === 'object' && (valor.seconds != null || valor._seconds != null)) {
            return Number(valor.seconds ?? valor._seconds) * 1000;
          }
          const millis = new Date(valor).getTime();
          return Number.isFinite(millis) ? millis : 0;
        };
        if (!existente || aMillis(f._actualizadoEn || f._creadoEn) >= aMillis(existente._actualizadoEn || existente._creadoEn)) {
          unicosMap.set(key, f);
        }
      }

      if (fin < facturasRender.length) {
        temporizador = setTimeout(() => procesarBloque(fin), 0);
      } else if (!cancelado) {
        setFacturasFiltradas(Array.from(unicosMap.values()));
        setFiltrandoFacturas(false);
      }
    };

    temporizador = setTimeout(() => procesarBloque(0), 0);
    return () => {
      cancelado = true;
      clearTimeout(temporizador);
    };
  }, [facturasRender, filtroProveedor, filtroFechaDesde, filtroFechaHasta, filtroDocumento, filtroEstadoPago, buscarValorEnObjeto, obtenerIdReal]);

  const ordenesFiltradas = useMemo(() => {
    return ordenesRender.filter((oc) => {
      const matchProv = !filtroProveedorOc || String(buscarValorEnObjeto(oc, ['proveedor_id'])) === String(filtroProveedorOc);
      const ocFecha = buscarValorEnObjeto(oc, ['fecha']);
      let matchFecha = true;
      if (filtroFechaDesdeOc && ocFecha && ocFecha < filtroFechaDesdeOc) matchFecha = false;
      if (filtroFechaHastaOc && ocFecha && ocFecha > filtroFechaHastaOc) matchFecha = false;

      let matchEstado = true;
      if (filtroEstadoOc) {
        matchEstado = String(buscarValorEnObjeto(oc, ['estado']) || 'pendiente').toLowerCase() === filtroEstadoOc.toLowerCase();
      }

      return matchProv && matchFecha && matchEstado;
    });
  }, [ordenesRender, filtroProveedorOc, filtroFechaDesdeOc, filtroFechaHastaOc, filtroEstadoOc, buscarValorEnObjeto]);

  const facturasActivasParaContador = useMemo(() => {
    return loteContadorPersonalizado ? loteContadorPersonalizado.facturas : facturasFiltradas;
  }, [loteContadorPersonalizado, facturasFiltradas]);

  const desdeContadorActivo = loteContadorPersonalizado ? loteContadorPersonalizado.desde : filtroFechaDesde;
  const hastaContadorActivo = loteContadorPersonalizado ? loteContadorPersonalizado.hasta : filtroFechaHasta;

  const handleArchivoSubido = async (e) => {
    if (!GOOGLE_SCRIPT_URL) return toast.error('ERROR: La variable GOOGLE_SCRIPT_URL no está configurada.');
    const archivo = e.target.files[0];
    if (!archivo) return;
    setLocalLoading(true);

    try {
      const reader = new FileReader();
      reader.readAsDataURL(archivo);
      reader.onload = async () => {
        const base64Data = reader.result;
        try {
          const data = await procesarFacturaConAI(base64Data, archivo.type);
          let proveedorEncontradoId = '';
          let candidatosFinales = [];
          const nombreProvBusqueda = data.proveedor || '';
          setNombreProveedorOCR(nombreProvBusqueda);

          if (nombreProvBusqueda && proveedores.length > 0) {
            const { mejor, candidatos } = buscarMejorMatch(nombreProvBusqueda, proveedores);
            if (mejor && candidatos.length === 1) {
              proveedorEncontradoId = buscarValorEnObjeto(mejor, ['id', 'ID', 'Id']);
            } else if (mejor && candidatos.length > 1) {
              candidatosFinales = candidatos;
              proveedorEncontradoId = buscarValorEnObjeto(mejor, ['id', 'ID', 'Id']);
            }
          }
          setCandidatosProveedor(candidatosFinales);

          const tipoComprobanteMapeado = mapearTipoComprobante(data.tipo_comprobante, data.tipo_factura, archivo.name || '');
          const comprobanteAnulaDetectado = data.comprobante_anula || data.comprobanteAnula || '';
          const nCompDetectado = String(data.n_factura || data.numero_comp || data.numero_factura || '').trim();
          let ptoVtaDetectado = '';
          let nCompLimpio = nCompDetectado;
          let nFacturaCompleto = nCompDetectado;

          if (nCompDetectado.includes('-')) {
            const partes = nCompDetectado.split('-').map((p) => p.trim());
            if (partes.length >= 2) {
              ptoVtaDetectado = partes[0].replace(/\D/g, '').padStart(4, '0');
              nCompLimpio = partes[1].replace(/\D/g, '');
              nFacturaCompleto = `${ptoVtaDetectado}-${nCompLimpio}`;
            }
          } else {
            const soloDigitos = nCompDetectado.replace(/\D/g, '');
            if (soloDigitos.length >= 10) {
              ptoVtaDetectado = soloDigitos.slice(0, 4).padStart(4, '0');
              nCompLimpio = soloDigitos.slice(4);
              nFacturaCompleto = `${ptoVtaDetectado}-${nCompLimpio}`;
            }
          }

          setFormData((prev) => ({
            ...prev,
            comprobante_tipo: tipoComprobanteMapeado,
            n_factura: nFacturaCompleto || prev.n_factura,
            punto_venta: ptoVtaDetectado || prev.punto_venta || '',
            proveedor_id: proveedorEncontradoId || prev.proveedor_id,
            proveedor: nombreProvBusqueda || prev.proveedor,
            fecha: (data && formatearFechaParaInput(data.fecha)) || prev.fecha,
            vencimiento: (data && formatearFechaParaInput(data.vencimiento)) || prev.vencimiento,
            estado_pago: 'pendiente',
            subtotal: data?.subtotal != null ? Math.abs(parseImporteFactura(data.subtotal)) : prev.subtotal,
            iva_21: data?.iva_21 != null ? Math.abs(parseImporteFactura(data.iva_21)) : prev.iva_21,
            iva_10_5: data?.iva_10_5 != null ? Math.abs(parseImporteFactura(data.iva_10_5)) : prev.iva_10_5,
            persp_iibb_bs_as: Math.abs(
              parseImporteFactura(data?.persp_iibb_bs_as ?? data?.percepcion_iibb ?? data?.iibb_bs_as) || prev.persp_iibb_bs_as
            ),
            persp_iibb_caba: parseImporteFactura(data?.persp_iibb_caba ?? data?.percepcion_iibb_caba) || prev.persp_iibb_caba,
            otros_impuestos: data?.otros_impuestos != null ? Math.abs(parseImporteFactura(data.otros_impuestos)) : prev.otros_impuestos,
            total: data?.total != null ? Math.abs(parseImporteFactura(data.total)) : prev.total,
            archivo_url: base64Data,
            comprobante_anula: comprobanteAnulaDetectado || prev.comprobante_anula,
          }));

          if (nombreProvBusqueda && !proveedorEncontradoId && candidatosFinales.length === 0) {
            setTimeout(() => toast.error(`⚠️ El OCR detectó el proveedor "${nombreProvBusqueda}" pero no se encontró.`), 100);
          }

          setIsAsignandoFactura(false);
          setIsUploadModalOpen(false);
          setIsFacturaModalOpen(true);
        } catch (fetchErr) {
          toast.error('⚠️ Error al leer factura: ' + fetchErr.message);
        } finally {
          setLocalLoading(false);
          e.target.value = '';
        }
      };
    } catch (err) {
      setLocalLoading(false);
      toast.error('Error: ' + err.message);
    }
  };

  const handleVerArchivo = (f) => {
    const archivoUrl = buscarValorEnObjeto(f, ['archivo_url', 'Archivo_url', 'archivo', 'Archivo']) || '';
    if (!archivoUrl || archivoUrl === 'Comprobante_Adjunto') return toast.error('No hay un enlace válido.');
    window.open(archivoUrl, '_blank');
  };

  const handleEditarFacturaClick = (f, asignando = false) => {
    setIsAsignandoFactura(asignando);
    const realId = buscarValorEnObjeto(f, ['id', 'ID', 'Id', 'codigo']);
    setEditingId(realId);
    setCandidatosProveedor([]);
    setNombreProveedorOCR('');

    const tipoGastoObtenido =
      buscarValorEnObjeto(f, ['tipo_gasto']) === 'A completar' || !buscarValorEnObjeto(f, ['tipo_gasto'])
        ? 'Presupuesto'
        : buscarValorEnObjeto(f, ['tipo_gasto']);
    const esGeneral = esCentroGeneralTipo(tipoGastoObtenido);

    const rubroImputacionVal =
      esGeneral || buscarValorEnObjeto(f, ['rubro_imputacion', 'Rubro_imputacion']) === 'A completar'
        ? ''
        : buscarValorEnObjeto(f, ['rubro_imputacion']);
    const tipoInsumoVal =
      esGeneral
        ? ''
        : buscarValorEnObjeto(f, ['tipo_insumo']) === 'A completar'
        ? 'Material'
        : buscarValorEnObjeto(f, ['tipo_insumo']) || 'Material';
    const subcuentaExtraVal =
      buscarValorEnObjeto(f, ['subcuenta_extra', 'Subcuenta_extra']) === 'A completar'
        ? ''
        : buscarValorEnObjeto(f, ['subcuenta_extra', 'Subcuenta_extra']) || '';

    let provIdVal = buscarValorEnObjeto(f, ['proveedor_id']);
    if ((!provIdVal || provIdVal === 0) && buscarValorEnObjeto(f, ['proveedor']) && proveedores.length > 0) {
      const { mejor } = buscarMejorMatch(buscarValorEnObjeto(f, ['proveedor']), proveedores);
      if (mejor) provIdVal = buscarValorEnObjeto(mejor, ['id', 'ID']);
    }

    setFormData({
      ...f,
      comprobante_tipo: buscarValorEnObjeto(f, ['comprobante_tipo']) || 'Factura A',
      punto_venta: buscarValorEnObjeto(f, ['punto_venta']) || '',
      n_factura: buscarValorEnObjeto(f, ['n_factura']) || '',
      proveedor_id: provIdVal || '',
      proveedor: buscarValorEnObjeto(f, ['proveedor']) || '',
      obra_id:
        esGeneral || buscarValorEnObjeto(f, ['obra_id']) === 'A completar'
          ? ''
          : buscarValorEnObjeto(f, ['obra_id']) || '',
      presupuesto_id:
        tipoGastoObtenido === 'Presupuesto' || tipoGastoObtenido === 'Viaticos-Nafta'
          ? buscarValorEnObjeto(f, ['presupuesto_id']) === 'A completar'
            ? ''
            : buscarValorEnObjeto(f, ['presupuesto_id'])
          : '',
      contrato_id:
        tipoGastoObtenido === 'Contrato de Mantenimiento'
          ? buscarValorEnObjeto(f, ['contrato_id']) === 'A completar'
            ? ''
            : buscarValorEnObjeto(f, ['contrato_id'])
          : '',
      tipo_gasto: tipoGastoObtenido,
      rubro_imputacion: rubroImputacionVal,
      tipo_insumo: tipoInsumoVal,
      detalle_gasto: buscarValorEnObjeto(f, ['detalle_gasto']) || '',
      subcuenta_extra: tipoGastoObtenido === 'Gasto Extra' ? subcuentaExtraVal : '',
      subcuenta_directa: tipoGastoObtenido === 'Gastos Directos' ? buscarValorEnObjeto(f, ['subcuenta_directa', 'Subcuenta_directa']) || '' : '',
      subcuenta_corriente: tipoGastoObtenido === 'Gasto Corriente' ? buscarValorEnObjeto(f, ['subcuenta_corriente', 'Subcuenta_corriente']) || '' : '',
      fecha: formatearFechaParaInput(buscarValorEnObjeto(f, ['fecha'])),
      vencimiento: formatearFechaParaInput(buscarValorEnObjeto(f, ['vencimiento'])),
      estado_pago: normalizarEstadoPago(buscarValorEnObjeto(f, ['estado_pago'])),
      subtotal: Math.abs(Number(buscarValorEnObjeto(f, ['subtotal']) || 0)),
      iva_21: Math.abs(Number(buscarValorEnObjeto(f, ['iva_21']) || 0)),
      iva_10_5: Math.abs(Number(buscarValorEnObjeto(f, ['iva_10_5']) || 0)),
      persp_iibb_bs_as: Math.abs(Number(buscarValorEnObjeto(f, ['persp_iibb_bs_as']) || 0)),
      persp_iibb_caba: Math.abs(Number(buscarValorEnObjeto(f, ['persp_iibb_caba']) || 0)),
      otros_impuestos: Math.abs(Number(buscarValorEnObjeto(f, ['otros_impuestos']) || 0)),
      total: Math.abs(Number(buscarValorEnObjeto(f, ['total']) || 0)),
      archivo_url: buscarValorEnObjeto(f, ['archivo_url']) || '',
      comprobante_anula: buscarValorEnObjeto(f, ['comprobante_anula']) || '',
      remitente: buscarValorEnObjeto(f, ['remitente']) || '',
      notificado_proveedor: Boolean(buscarValorEnObjeto(f, ['notificado_proveedor'])),
    });
    setIsFacturaModalOpen(true);
  };

  const handleAsignarFacturaClick = (f) => {
    handleEditarFacturaClick(f, true);
  };

  const buscarFacturaDuplicada = async () => {
    if (!formData.proveedor_id || !formData.n_factura) return null;

    const proveedorSeleccionado = proveedores.find((proveedor) =>
      String(buscarValorEnObjeto(proveedor, ['id', 'ID', 'Id'])) === String(formData.proveedor_id)
    );
    const cuitProveedor = String(buscarValorEnObjeto(proveedorSeleccionado, ['cuit', 'CUIT']) || '').trim();
    const cuitDigitos = cuitProveedor.replace(/\D/g, '');
    const cuitActual = cuitDigitos || String(formData.cuit || '').replace(/\D/g, '');
    const proveedorActual = normalizarProveedorFactura(
      buscarValorEnObjeto(proveedorSeleccionado, ['razon_social', 'nombre', 'Razon_social']) || formData.proveedor
    );
    const consultas = [getDocs(query(
      collection(db, 'facturas_compras'),
      where('proveedor_id', '==', formData.proveedor_id)
    ))];
    if (formData.proveedor) {
      consultas.push(getDocs(query(collection(db, 'facturas_compras'), where('proveedor', '==', formData.proveedor))));
    }
    for (const cuit of new Set([cuitProveedor, cuitDigitos].filter(Boolean))) {
      consultas.push(getDocs(query(collection(db, 'facturas_compras'), where('cuit', '==', cuit))));
    }
    const variantesNumero = new Set([
      String(formData.n_factura || '').trim(),
      String(formData.n_factura || '').replace(/\D/g, ''),
    ].filter(Boolean));
    for (const variante of variantesNumero) {
      for (const campo of ['n_factura', 'numero_comp', 'numero_factura']) {
        consultas.push(getDocs(query(collection(db, 'facturas_compras'), where(campo, '==', variante))));
      }
    }
    const snapshots = await Promise.all(consultas);
    const docs = new Map(snapshots.flatMap((snapshot) => snapshot.docs).map((doc) => [doc.id, doc]));
    const claveNueva = obtenerIdentificadorComprobante(formData);
    const codigoActual = String(formData.codigo || '').trim();
    const duplicada = [...docs.values()].find((doc) => {
      if (String(doc.id) === String(editingId || '')) return false;
      const factura = { id: doc.id, ...doc.data() };
      if (codigoActual && String(factura.codigo || '').trim() === codigoActual) return false;
      const identidadExistente = obtenerIdentificadorComprobante({
        comprobante_tipo: buscarValorEnObjeto(factura, ['comprobante_tipo', 'tipo_comprobante']),
        punto_venta: buscarValorEnObjeto(factura, ['punto_venta', 'puntoVenta']),
        n_factura: buscarValorEnObjeto(factura, ['n_factura', 'numero_comp', 'numero_factura']),
      });
      if (identidadExistente !== claveNueva) return false;

      const cuitExistente = String(buscarValorEnObjeto(factura, ['cuit', 'CUIT']) || '').replace(/\D/g, '');
      const proveedorRelacionado = proveedores.find((proveedor) =>
        String(buscarValorEnObjeto(proveedor, ['id', 'ID', 'Id'])) ===
        String(buscarValorEnObjeto(factura, ['proveedor_id', 'Proveedor_id']))
      );
      const proveedorExistente = normalizarProveedorFactura(
        buscarValorEnObjeto(proveedorRelacionado, ['razon_social', 'nombre', 'Razon_social']) ||
        buscarValorEnObjeto(factura, ['proveedor', 'Proveedor'])
      );
      const mismoCuit = cuitActual && cuitExistente && cuitActual === cuitExistente;
      const mismoProveedor = proveedorActual && proveedorExistente && proveedorActual === proveedorExistente;
      return Boolean(mismoCuit || mismoProveedor);
    });

    return duplicada ? { id: duplicada.id, ...duplicada.data() } : null;
  };

  const handleGuardarFactura = async (e) => {
    e.preventDefault();
    if (isSaving) return;

    if (isAsignandoFactura && (!formData.proveedor_id || !String(formData.n_factura || '').trim())) {
      toast.error('Para asignar la factura, seleccioná un proveedor y verificá el número de factura.');
      return;
    }

    // Las facturas recibidas como "A asignar" se verifican recién aquí,
    // después de confirmar proveedor y datos del comprobante.
    const verificarDuplicado = Boolean(formData.proveedor_id && formData.n_factura && (!editingId || isAsignandoFactura));
    if (verificarDuplicado) {
      setIsSaving(true);
      try {
        const facturaDuplicada = await buscarFacturaDuplicada();
        if (facturaDuplicada) {
          const codigo = facturaDuplicada.codigo ? ` (${facturaDuplicada.codigo})` : '';
          toast.error(`La factura ${formData.n_factura} ya existe para este proveedor${codigo}.`);
          if (formData.remitente) {
            try {
              const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
              const response = await fetch('/api/resend-duplicate-invoice', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
                body: JSON.stringify({
                  to: formData.remitente,
                  invoiceNumber: formData.n_factura,
                  supplier: formData.proveedor,
                  existingCode: facturaDuplicada.codigo || '',
                  pendingId: editingId || '',
                  existingId: facturaDuplicada.id || '',
                  messageId: formData.resend_message_id || formData.email_message_id || formData.message_id || '',
                }),
              });
              const result = await response.json();
              if (!response.ok || !result.success) throw new Error(result.error || 'No se pudo enviar el aviso por correo.');
              toast.success('Aviso de factura repetida enviado por correo.');
            } catch (errorMail) {
              console.error('Error notificando duplicado por Resend:', errorMail);
              toast.error(`La factura no se guardó. Falló el aviso por correo: ${errorMail.message || 'error desconocido'}`);
            }
          }
          // Si la factura pendiente vino por correo y ya se identificó como
          // duplicada, quitar solo ese registro pendiente; conservar la original.
          if (isAsignandoFactura && editingId) {
            try {
              const codigoPendiente = String(formData.codigo || '').trim();
              const idToken = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
              if (!idToken) throw new Error('La sesión venció; iniciá sesión nuevamente para eliminar el pendiente.');
              const responseDelete = await fetch(GOOGLE_SCRIPT_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                  action: 'eliminarFacturaDuplicadaPendiente',
                  codigo: codigoPendiente,
                  idToken,
                }),
              });
              const resultadoDelete = await responseDelete.json();
              if (!responseDelete.ok || !resultadoDelete.success) {
                throw new Error(resultadoDelete.error || 'Apps Script no pudo borrar el pendiente.');
              }
              const idsEliminados = new Set([String(editingId), ...(resultadoDelete.ids || []).map(String)]);
              setDeletedFacturas((prev) => [...new Set([...prev, ...idsEliminados])]);
              setFacturasHistoricas((prev) => prev.filter((factura) => !idsEliminados.has(obtenerIdReal(factura))));
              setOptimisticFacturas((prev) => prev.filter((factura) => !idsEliminados.has(obtenerIdReal(factura))));
              setIsFacturaModalOpen(false);
              setEditingId(null);
              setIsAsignandoFactura(false);
              toast.success('El registro duplicado se eliminó de “A asignar”. La factura original se conservó.');
            } catch (errorDelete) {
              console.error('No se pudo eliminar el registro duplicado pendiente:', errorDelete);
              toast.error(`Se detectó el duplicado, pero no se pudo borrar el registro pendiente: ${errorDelete.message || 'error desconocido'}`);
            }
          }
          setIsSaving(false);
          return;
        }
      } catch (error) {
        console.error('Error verificando duplicado de factura:', error);
        toast.error('No se pudo verificar si la factura ya existe. No se guardó.');
        setIsSaving(false);
        return;
      }
      setIsSaving(false);
    }

    const facturaOriginal = editingId
      ? facturasRender.find((f) => obtenerIdReal(f) === String(editingId))
      : null;
    const estabaAAsignar =
      String(buscarValorEnObjeto(facturaOriginal, ['estado_pago']) || '')
        .trim()
        .toLowerCase() === 'a asignar';

    const codigoFinal = editingId ? formData.codigo || generarSiguienteCodigoFactura() : generarSiguienteCodigoFactura();
    const proveedorSeleccionado = proveedores.find((proveedor) =>
      String(buscarValorEnObjeto(proveedor, ['id', 'ID', 'Id'])) === String(formData.proveedor_id)
    );
    const nombreProveedorSeleccionado = buscarValorEnObjeto(proveedorSeleccionado, ['razon_social', 'nombre', 'Razon_social']) || formData.proveedor;
    const cuitProveedor = buscarValorEnObjeto(proveedorSeleccionado, ['cuit', 'CUIT']) || formData.cuit || '';
    const esNotaCredito =
      String(formData.comprobante_tipo || '')
        .toLowerCase()
        .includes('nota de crédito') ||
      String(formData.comprobante_tipo || '')
        .toLowerCase()
        .includes('nota de credito');
    const factorSigno = esNotaCredito ? -1 : 1;
    const esPresupuestario =
      formData.tipo_gasto === 'Presupuesto' || formData.tipo_gasto === 'Viaticos-Nafta';
    const esContrato = formData.tipo_gasto === 'Contrato de Mantenimiento';
    const esGastoLibre = esCentroGeneralTipo(formData.tipo_gasto);
    const esGastoExtra = formData.tipo_gasto === 'Gasto Extra';
    const subcuentaExtraFinal = esGastoExtra ? String(formData.subcuenta_extra || '').trim() : '';
    const subcuentaDirectaFinal = formData.tipo_gasto === 'Gastos Directos' ? String(formData.subcuenta_directa || '').trim() : '';
    const subcuentaCorrienteFinal = formData.tipo_gasto === 'Gasto Corriente' ? String(formData.subcuenta_corriente || '').trim() : '';
    const tempId = editingId || `temp_${Date.now()}`;

    const estadoPagoFinal =
      estabaAAsignar && !isAsignandoFactura
        ? 'a asignar'
        : esNotaCredito
        ? 'pendiente'
        : isAsignandoFactura
        ? 'pendiente'
        : formData.estado_pago;

    const datosOptimistas = {
      ...formData,
      id: tempId,
      codigo: codigoFinal,
      archivo_url: '',
      subtotal: Math.abs(Number(formData.subtotal) || 0) * factorSigno,
      iva_21: Math.abs(Number(formData.iva_21) || 0) * factorSigno,
      iva_10_5: Math.abs(Number(formData.iva_10_5) || 0) * factorSigno,
      persp_iibb_bs_as: Math.abs(Number(formData.persp_iibb_bs_as) || 0) * factorSigno,
      persp_iibb_caba: Math.abs(Number(formData.persp_iibb_caba) || 0) * factorSigno,
      otros_impuestos: Math.abs(Number(formData.otros_impuestos) || 0) * factorSigno,
      total: calcularTotalFactura(formData) * factorSigno,
      estado_pago: estadoPagoFinal,
      n_factura: formData.n_factura,
      numero_comp: formData.n_factura,
      proveedor_id: formData.proveedor_id,
      proveedor: nombreProveedorSeleccionado,
      cuit: cuitProveedor,
      obra_id: esPresupuestario || esContrato ? formData.obra_id : '',
      presupuesto_id: esPresupuestario ? formData.presupuesto_id : '',
      contrato_id: esContrato ? formData.contrato_id : '',
      rubro_imputacion: esPresupuestario || esContrato ? formData.rubro_imputacion : '',
      rubro_presupuesto: esPresupuestario || esContrato ? formData.rubro_imputacion : '',
      rubro: esPresupuestario || esContrato ? formData.rubro_imputacion : '',
      tipo_insumo: esPresupuestario || esContrato ? formData.tipo_insumo : '',
      insumo: esPresupuestario || esContrato ? formData.tipo_insumo : '',
      detalle_gasto: esGastoLibre ? formData.detalle_gasto : '',
      subcuenta_extra: subcuentaExtraFinal,
      subcuenta_directa: subcuentaDirectaFinal,
      subcuenta_corriente: subcuentaCorrienteFinal,
      es_nota_credito: esNotaCredito,
      comprobante_anula: esNotaCredito ? formData.comprobante_anula || '' : '',
      remitente: formData.remitente || '',
      notificado_proveedor: Boolean(formData.notificado_proveedor),
    };

    const backupOptimistic = [...optimisticFacturas];
    setOptimisticFacturas((prev) =>
      editingId ? prev.map((p) => (p.id === editingId ? datosOptimistas : p)) : [datosOptimistas, ...prev]
    );
    setIsFacturaModalOpen(false);
    setIsAsignandoFactura(false);
    setIsSaving(true);

    try {
      let archivoUrlFinal = formData.archivo_url || '';
      if (archivoUrlFinal && archivoUrlFinal.indexOf('data:') === 0) {
        try {
          archivoUrlFinal = await subirArchivoADrive(archivoUrlFinal, 'Facturas');
        } catch (errorDrive) {
          toast.error('⚠️ No se pudo subir el archivo a Drive: ' + errorDrive.message);
          archivoUrlFinal = '';
        }
      }

      const payloadData = { ...datosOptimistas, archivo_url: archivoUrlFinal };
      const datosLimpios = {};
      Object.keys(payloadData).forEach((key) => {
        if (payloadData[key] !== undefined) datosLimpios[key] = payloadData[key];
      });
      delete datosLimpios._creadoEn;
      delete datosLimpios._actualizadoEn;
      delete datosLimpios.id;

      let nuevoDocId = editingId;
      if (editingId) {
        await actualizarDoc('facturas_compras', editingId, datosLimpios);
        setFacturasHistoricas((prev) => prev.map((factura) =>
          obtenerIdReal(factura) === String(editingId)
            ? { ...factura, ...datosLimpios, _actualizadoEn: new Date(), id: editingId }
            : factura
        ));
        setOptimisticFacturas((prev) => prev.map((p) => (p.id === editingId ? { ...p, archivo_url: archivoUrlFinal } : p)));
      } else {
        nuevoDocId = await crearDoc('facturas_compras', datosLimpios);
        setOptimisticFacturas((prev) => prev.map((p) => (p.id === tempId ? { ...p, id: nuevoDocId, archivo_url: archivoUrlFinal } : p)));
      }

      if (formData.remitente && !formData.notificado_proveedor && estadoPagoFinal !== 'a asignar') {
        try {
          const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
          const resMail = await fetch(GOOGLE_SCRIPT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'enviarConfirmacionFactura',
              email: formData.remitente,
              n_factura: formData.n_factura,
              proveedor: formData.proveedor,
              idToken,
            }),
          });
          const dataMail = await resMail.json();
          if (dataMail.success) await actualizarDoc('facturas_compras', nuevoDocId, { notificado_proveedor: true });
        } catch (e) {
          console.error(e);
        }
      }

      setCandidatosProveedor([]);
      setNombreProveedorOCR('');
      toast.success('Factura guardada correctamente');
    } catch (err) {
      setOptimisticFacturas(backupOptimistic);
      toast.error('⚠️ Error al guardar: ' + err.message);
      setIsFacturaModalOpen(true);
    } finally {
      setIsSaving(false);
    }
  };

  const handleEliminarFactura = async (f) => {
    const facturaId = obtenerIdReal(f);
    if (!facturaId) return toast.error('⚠️ Error: No se pudo identificar el ID.');

    const estadoPago = String(buscarValorEnObjeto(f, ['estado_pago']) || '').toLowerCase();
    const esNC = String(buscarValorEnObjeto(f, ['comprobante_tipo']) || '')
      .toLowerCase()
      .includes('nota de crédito');
    if (esNC && estadoPago === 'contabilizado') return toast.error('⚠️ NC Contabilizada. Descontabilizar primero.');

    if (!window.confirm('¿Eliminar esta factura?')) return;

    setDeletedFacturas((prev) => [...prev, facturaId]);
    try {
      if (facturaId.startsWith('temp_')) setOptimisticFacturas((prev) => prev.filter((x) => obtenerIdReal(x) !== facturaId));
      else await eliminarDoc('facturas_compras', facturaId);
      toast.success('Factura eliminada');
    } catch (err) {
      setDeletedFacturas((prev) => prev.filter((id) => id !== facturaId));
      toast.error('Error: ' + err.message);
    }
  };

  const handleAgregarInsumoOc = () =>
    setFormDataOc((prev) => ({
      ...prev,
      insumos_oc: [...prev.insumos_oc, { id: Date.now(), descripcion: '', cantidad: 1, unidad: 'unidad', p_unitario: 0, total: 0 }],
    }));

  const handleCambiarInsumoOc = (id, campo, valor) => {
    const nuevos = formDataOc.insumos_oc.map((item) => {
      if (item.id === id) {
        const actualizado = { ...item, [campo]: valor };
        if (campo === 'cantidad' || campo === 'p_unitario') {
          actualizado.total = (Number(actualizado.cantidad) || 0) * (Number(actualizado.p_unitario) || 0);
        }
        return actualizado;
      }
      return item;
    });
    const nuevoSubtotal = nuevos.reduce((acc, curr) => acc + (Number(curr.total) || 0), 0);
    setFormDataOc((prev) => ({
      ...prev,
      insumos_oc: nuevos,
      subtotal: nuevoSubtotal,
      iva_21: nuevoSubtotal * 0.21,
      total: nuevoSubtotal * 1.21,
    }));
  };

  const handleQuitarInsumoOc = (id) => {
    const nuevos = formDataOc.insumos_oc.filter((i) => i.id !== id);
    const nuevoSubtotal = nuevos.reduce((acc, curr) => acc + (Number(curr.total) || 0), 0);
    setFormDataOc((prev) => ({
      ...prev,
      insumos_oc: nuevos,
      subtotal: nuevoSubtotal,
      iva_21: nuevoSubtotal * 0.21,
      total: nuevoSubtotal * 1.21,
    }));
  };

  const handleEditarOcClick = (oc) => {
    setEditingOcId(buscarValorEnObjeto(oc, ['id', 'ID', 'Id', 'codigo']));
    let insumosParseados = [];
    try {
      insumosParseados =
        typeof oc.insumos_oc === 'string' ? JSON.parse(oc.insumos_oc) : Array.isArray(oc.insumos_oc) ? oc.insumos_oc : [];
    } catch (err) {
      insumosParseados = [];
    }
    if (insumosParseados.length === 0) {
      insumosParseados = [{ id: Date.now(), descripcion: '', cantidad: 1, unidad: 'unidad', p_unitario: 0, total: 0 }];
    }
    setFormDataOc({
      ...oc,
      fecha: formatearFechaParaInput(oc.fecha),
      fecha_entrega: formatearFechaParaInput(oc.fecha_entrega),
      condiciones_pago: oc.condiciones_pago || '',
      plazo_entrega: oc.plazo_entrega || '',
      lugar_entrega: oc.lugar_entrega || '',
      observaciones: oc.observaciones || '',
      firma_sice: oc.firma_sice || '',
      firma_proveedor: oc.firma_proveedor || '',
      insumos_oc: insumosParseados,
    });
    setIsOcModalOpen(true);
  };

  const handleGuardarOc = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    const codigoFinal = editingOcId ? formDataOc.codigo : generarSiguienteCodigoOc();
    const tempId = editingOcId || `temp_${Date.now()}`;
    const payloadData = { ...formDataOc, codigo: codigoFinal, insumos_oc: JSON.stringify(formDataOc.insumos_oc) };

    const datosOptimistas = { ...payloadData, id: tempId };
    const backup = [...optimisticOcs];

    setOptimisticOcs((prev) =>
      editingOcId ? prev.map((p) => (p.id === editingOcId ? datosOptimistas : p)) : [datosOptimistas, ...prev]
    );
    setIsOcModalOpen(false);
    setIsSaving(true);

    try {
      const datosLimpios = {};
      Object.keys(payloadData).forEach((key) => {
        if (payloadData[key] !== undefined) datosLimpios[key] = payloadData[key];
      });
      delete datosLimpios._creadoEn;
      delete datosLimpios._actualizadoEn;
      delete datosLimpios.id;

      if (editingOcId) {
        await actualizarDoc('ordenes_compra', editingOcId, datosLimpios);
      } else {
        const nuevoDocId = await crearDoc('ordenes_compra', datosLimpios);
        setOptimisticOcs((prev) => prev.map((p) => (p.id === tempId ? { ...p, id: nuevoDocId } : p)));
      }
      toast.success('Orden de Compra guardada');
    } catch (err) {
      setOptimisticOcs(backup);
      toast.error('Error al guardar OC: ' + err.message);
      setIsOcModalOpen(true);
    } finally {
      setIsSaving(false);
    }
  };

  const handleEliminarOc = async (oc) => {
    const ocId = obtenerIdReal(oc);
    if (!ocId || !window.confirm('¿Eliminar Orden de Compra?')) return;
    setDeletedOcs((prev) => [...prev, ocId]);
    try {
      if (ocId.startsWith('temp_')) setOptimisticOcs((prev) => prev.filter((x) => obtenerIdReal(x) !== ocId));
      else await eliminarDoc('ordenes_compra', ocId);
      toast.success('OC eliminada');
    } catch (err) {
      setDeletedOcs((prev) => prev.filter((id) => id !== ocId));
      toast.error('Error: ' + err.message);
    }
  };

  const handleGenerarPdfOc = async (oc) => {
    if (!GOOGLE_SCRIPT_URL) return toast.error('ERROR: GOOGLE_SCRIPT_URL no configurada.');
    const ocId = buscarValorEnObjeto(oc, ['id', 'ID', 'Id', 'codigo']);
    setGenerandoPdfOcId(ocId);

    try {
      const prov = (proveedores || []).find(
        (p) => String(buscarValorEnObjeto(p, ['id'])) === String(buscarValorEnObjeto(oc, ['proveedor_id']))
      );
      const obra = (obras || []).find((o) => String(buscarValorEnObjeto(o, ['id'])) === String(buscarValorEnObjeto(oc, ['obra_id'])));
      let insumos = [];
      try {
        insumos = typeof oc.insumos_oc === 'string' ? JSON.parse(oc.insumos_oc) : Array.isArray(oc.insumos_oc) ? oc.insumos_oc : [];
      } catch (e) {
        /* noop */
      }

      const payload = {
        action: 'generar_pdf_orden_compra',
        tabla: 'OrdenesCompra',
        orden: {
          codigo: oc.codigo,
          fecha: oc.fecha,
          fecha_entrega: oc.fecha_entrega,
          subtotal: oc.subtotal || 0,
          iva_21: oc.iva_21 || 0,
          total: oc.total || 0,
          condiciones_pago: oc.condiciones_pago || '',
          plazo_entrega: oc.plazo_entrega || '',
          lugar_entrega: oc.lugar_entrega || '',
          observaciones: oc.observaciones || '',
          firma_sice: oc.firma_sice || '',
          firma_proveedor: oc.firma_proveedor || '',
        },
        proveedor: {
          razon_social: prov?.razon_social || '',
          cuit: prov?.cuit || '',
          direccion: prov?.direccion || '',
          telefono: prov?.telefono || '',
        },
        obra: {
          codigo: obra?.codigo || '',
          nombre: obra?.nombre || obra?.nombre_obra || '',
        },
        insumos,
      };
      payload.idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';

      const res = await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (data && data.success && data.pdf_url) window.open(data.pdf_url, '_blank');
      else toast.error('Error PDF: ' + (data.error || 'desconocido'));
    } catch (err) {
      toast.error('Error: ' + err.message);
    } finally {
      setGenerandoPdfOcId(null);
    }
  };

  const handleEnviarAlContador = async (e) => {
    e.preventDefault();
    if (!emailContador || emailContador.indexOf('@') === -1) return toast.error('Correo inválido.');
    if (facturasActivasParaContador.length === 0) return toast.error('No hay facturas para enviar.');

    setEnviandoFacturas(true);
    try {
      const facturasParaEnviar = facturasActivasParaContador
        .filter((f) => !obtenerIdReal(f).startsWith('temp_'))
        .map((f, index) => {
          const provId = buscarValorEnObjeto(f, ['proveedor_id']);
          const provObj = (proveedores || []).find((p) => String(buscarValorEnObjeto(p, ['id'])) === String(provId));

          let codigoReal = buscarValorEnObjeto(f, ['codigo']);
          if (!codigoReal || !String(codigoReal).startsWith('FAC-')) {
            codigoReal = `FAC-${String(index + 1).padStart(4, '0')}`;
          }

          return {
            ...f,
            codigo: codigoReal,
            proveedor: provObj?.razon_social || provObj?.nombre || f.proveedor || 'Proveedor Desconocido',
          };
        });

      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const res = await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'enviarFacturasAlContador',
          email: emailContador,
          fechaDesde: desdeContadorActivo ? formatearFechaDisplay(desdeContadorActivo) : 'Inicio',
          fechaHasta: hastaContadorActivo ? formatearFechaDisplay(hastaContadorActivo) : 'Fin',
          facturas: facturasParaEnviar,
          idToken,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success('✅ Correo enviado.');
        setIsEnviarContadorModalOpen(false);
        setLoteContadorPersonalizado(null);
        setEmailContador('');
      } else {
        toast.error('⚠️ Error: ' + data.error);
      }
    } catch (err) {
      toast.error('Error de red.');
    } finally {
      setEnviandoFacturas(false);
    }
  };

  const topeActualFacturas = filtroFechaDesde || filtroFechaHasta ? 500 : 100;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <div className="bg-white p-6 rounded-2xl border border-slate-300 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Compras</h1>
          <p className="text-slate-500 text-sm mt-1">Órdenes de compra, facturas de proveedores y estados de cuenta generales</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => {
              setEditingOcId(null);
              setFormDataOc({
                codigo: generarSiguienteCodigoOc(),
                proveedor_id: '',
                obra_id: '',
                fecha: new Date().toISOString().split('T')[0],
                fecha_entrega: '',
                estado: 'pendiente',
                subtotal: 0,
                iva_21: 0,
                total: 0,
                condiciones_pago: '',
                plazo_entrega: '',
                lugar_entrega: '',
                observaciones: '',
                firma_sice: nombreUsuarioLogueado,
                firma_proveedor: '',
                insumos_oc: [{ id: Date.now(), descripcion: '', cantidad: 1, unidad: 'unidad', p_unitario: 0, total: 0 }],
              });
              setIsOcModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-medium text-sm transition-colors shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Nueva OC
          </button>
          <button
            onClick={() => {
              setEditingId(null);
              setIsAsignandoFactura(false);
              setCandidatosProveedor([]);
              setNombreProveedorOCR('');
              setFormData({
                codigo: generarSiguienteCodigoFactura(),
                comprobante_tipo: 'Factura A',
                punto_venta: '',
                n_factura: '',
                proveedor_id: '',
                proveedor: '',
                obra_id: '',
                presupuesto_id: '',
                contrato_id: '',
                tipo_gasto: 'Presupuesto',
                rubro_imputacion: '',
                tipo_insumo: 'Material',
                detalle_gasto: '',
                subcuenta_extra: '',
                fecha: new Date().toISOString().split('T')[0],
                vencimiento: '',
                estado_pago: 'pendiente',
                subtotal: 0,
                iva_21: 0,
                iva_10_5: 0,
                persp_iibb_bs_as: 0,
                persp_iibb_caba: 0,
                otros_impuestos: 0,
                total: 0,
                archivo_url: '',
                comprobante_anula: '',
                remitente: '',
                notificado_proveedor: false,
              });
              setIsUploadModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-medium text-sm transition-colors shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Nueva Factura
          </button>
          <button
            onClick={() => {
              setLoteContadorPersonalizado(null);
              setIsEnviarContadorModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium text-sm transition-colors shadow-sm cursor-pointer"
          >
            <Mail className="w-4 h-4" /> Enviar a Contador
          </button>
        </div>
      </div>

      {/* 🔑 FILTROS DINÁMICOS PARA FACTURAS Y ÓRDENES */}
      {activeTab !== 'centros_generales' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 bg-white p-4 rounded-2xl border border-slate-300 shadow-sm items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Proveedor</label>
            <BuscadorSelect
              opciones={[{ id: '', label: 'Todos los Proveedores' }, ...opcionesProveedores]}
              value={activeTab === 'facturas' ? filtroProveedor : filtroProveedorOc}
              onChange={activeTab === 'facturas' ? setFiltroProveedor : setFiltroProveedorOc}
              placeholder="Todos"
              minChars={3}
            />
          </div>

          {activeTab === 'facturas' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Estado de Pago</label>
                <select
                  value={filtroEstadoPago}
                  onChange={(e) => setFiltroEstadoPago(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 uppercase outline-none focus:border-amber-500 cursor-pointer"
                >
                  <option value="">Todos</option>
                  <option value="a asignar">A Asignar</option>
                  <option value="pendiente">Pendiente</option>
                  <option value="contabilizado">Contabilizado</option>
                  <option value="pagado">Pagado</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Doc. Aprobado</label>
                <select
                  value={filtroDocumento}
                  onChange={(e) => setFiltroDocumento(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 uppercase outline-none focus:border-amber-500 cursor-pointer"
                >
                  <option value="">Todos</option>
                  <optgroup label="Presupuestos">
                    {listaPresupuestosFinal.map((pr) => (
                      <option key={`pr-${pr.id}`} value={`PRES-${pr.id}`}>
                        {pr.codigo} - {pr.nombre}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Contratos">
                    {listaContratosFinal.map((c, idx) => (
                      <option key={`c-${c.id || idx}`} value={`CONT-${c.id || idx}`}>
                        [{c.codigo || 'S/C'}] {c.nombre || 'Contrato'}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </>
          )}

          {activeTab === 'ordenes' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Estado de la OC</label>
                <select
                  value={filtroEstadoOc}
                  onChange={(e) => setFiltroEstadoOc(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 uppercase outline-none focus:border-amber-500 cursor-pointer"
                >
                  <option value="">Todos</option>
                  <option value="pendiente">Pendiente</option>
                  <option value="aprobada">Aprobada</option>
                  <option value="recibida">Recibida</option>
                </select>
              </div>
              <div></div>
            </>
          )}

          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Desde</label>
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
              <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="date"
                value={activeTab === 'facturas' ? filtroFechaDesde : filtroFechaDesdeOc}
                onChange={(e) => (activeTab === 'facturas' ? setFiltroFechaDesde(e.target.value) : setFiltroFechaDesdeOc(e.target.value))}
                className="w-full bg-transparent text-xs font-semibold text-slate-700 outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Hasta</label>
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
              <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="date"
                value={activeTab === 'facturas' ? filtroFechaHasta : filtroFechaHastaOc}
                onChange={(e) => (activeTab === 'facturas' ? setFiltroFechaHasta(e.target.value) : setFiltroFechaHastaOc(e.target.value))}
                className="w-full bg-transparent text-xs font-semibold text-slate-700 outline-none"
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab('ordenes')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'ordenes'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Órdenes de Compra ({ordenesRender.length})
        </button>
        <button
          onClick={() => setActiveTab('facturas')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'facturas'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Facturas ({facturasRender.length})
        </button>
        <button
          onClick={() => setActiveTab('centros_generales')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'centros_generales'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Estado de Cuenta (Directos / Corrientes / Extra)
        </button>
      </div>

      {activeTab === 'facturas' && (
        <div className="bg-white rounded-2xl border border-slate-300 shadow-sm overflow-hidden">
          <div className="p-3 bg-slate-100 border-b text-[11px] text-slate-600 flex flex-wrap justify-between items-center gap-2">
            <span>
              Total: <b>{facturasRender.length}</b> | Filtradas: <b>{facturasFiltradas.length}</b>
              {filtrandoFacturas && <span className="ml-2 text-amber-700">Aplicando filtros...</span>}
            </span>
            {!cargarTodoFacturas && (facturas || []).length >= topeActualFacturas && (
              <button
                type="button"
                onClick={handleCargarTodoFacturas}
                disabled={cargandoTodoFacturas}
                className="px-3 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-wait"
              >
                {cargandoTodoFacturas ? `Cargando... ${cantidadCargadaFacturas}` : 'Cargar todo'}
              </button>
            )}
          </div>

          <TablaFacturas
            facturasFiltradas={facturasFiltradas}
            proveedores={proveedores}
            buscarValorEnObjeto={buscarValorEnObjeto}
            handleVerArchivo={handleVerArchivo}
            handleEditarFacturaClick={handleEditarFacturaClick}
            handleAsignarFacturaClick={handleAsignarFacturaClick}
            handleEliminarFactura={handleEliminarFactura}
            formatearFechaDisplay={formatearFechaDisplay}
            esACompletar={esACompletar}
            obtenerIdReal={obtenerIdReal}
          />
        </div>
      )}

      {activeTab === 'ordenes' && (
        <div className="bg-white rounded-2xl border border-slate-300 shadow-sm overflow-hidden">
          <TablaOrdenesCompra
            ordenesFiltradas={ordenesFiltradas}
            proveedores={proveedores}
            obras={obras}
            buscarValorEnObjeto={buscarValorEnObjeto}
            handleGenerarPdfOc={handleGenerarPdfOc}
            generandoPdfOcId={generandoPdfOcId}
            handleEditarOcClick={handleEditarOcClick}
            handleEliminarOc={handleEliminarOc}
            formatearFechaDisplay={formatearFechaDisplay}
            obtenerIdReal={obtenerIdReal}
          />
        </div>
      )}

      {activeTab === 'centros_generales' && (
        <EstadoCuentaCentrosGenerales
          facturasRender={facturasRender}
          proveedores={proveedores}
          buscarValorEnObjeto={buscarValorEnObjeto}
          formatearFechaDisplay={formatearFechaDisplay}
          handleVerArchivo={handleVerArchivo}
          handleEditarFacturaClick={handleEditarFacturaClick}
          esACompletar={esACompletar}
          obtenerIdReal={obtenerIdReal}
          onAbrirEnviarContadorFiltrado={(listaFiltrada, rango) => {
            setLoteContadorPersonalizado({
              facturas: listaFiltrada,
              desde: rango?.desde || '',
              hasta: rango?.hasta || '',
            });
            setIsEnviarContadorModalOpen(true);
          }}
        />
      )}

      <ModalOrdenCompra
        isOpen={isOcModalOpen}
        onClose={() => setIsOcModalOpen(false)}
        onSubmit={handleGuardarOc}
        formDataOc={formDataOc}
        setFormDataOc={setFormDataOc}
        isSaving={isSaving}
        editingOcId={editingOcId}
        obras={obras}
        opcionesProveedores={opcionesProveedores}
        handleAgregarInsumoOc={handleAgregarInsumoOc}
        handleCambiarInsumoOc={handleCambiarInsumoOc}
        handleQuitarInsumoOc={handleQuitarInsumoOc}
        buscarValorEnObjeto={buscarValorEnObjeto}
      />

      <ModalSubirFactura
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onCargarSinComprobante={() => {
          setIsUploadModalOpen(false);
          setIsFacturaModalOpen(true);
        }}
        handleArchivoSubido={handleArchivoSubido}
        localLoading={localLoading}
      />

      <ModalFactura
        isOpen={isFacturaModalOpen}
        onClose={() => {
          setIsFacturaModalOpen(false);
          setIsAsignandoFactura(false);
        }}
        onSubmit={handleGuardarFactura}
        formData={formData}
        setFormData={setFormData}
        isSaving={isSaving}
        editingId={editingId}
        candidatosProveedor={candidatosProveedor}
        nombreProveedorOCR={nombreProveedorOCR}
        opcionesProveedores={opcionesProveedores}
        obras={obras}
        listaPresupuestosFinal={listaPresupuestosFinal}
        listaContratosFinal={listaContratosFinal}
        rubrosDelPresupuesto={rubrosDelPresupuesto}
        gastosGeneralesDelPresupuesto={gastosGeneralesDelPresupuesto}
        subcuentasExtraDisponibles={subcuentasExtraDisponibles}
        subcuentasDirectasDisponibles={subcuentasDirectasDisponibles}
        subcuentasCorrientesDisponibles={subcuentasCorrientesDisponibles}
        buscarValorEnObjeto={buscarValorEnObjeto}
      />

      <ModalEnviarContador
        isOpen={isEnviarContadorModalOpen}
        onClose={() => {
          setIsEnviarContadorModalOpen(false);
          setLoteContadorPersonalizado(null);
        }}
        onSubmit={handleEnviarAlContador}
        emailContador={emailContador}
        setEmailContador={setEmailContador}
        enviandoFacturas={enviandoFacturas}
        cantidadFacturas={facturasActivasParaContador.length}
        filtroFechaDesde={desdeContadorActivo}
        filtroFechaHasta={hastaContadorActivo}
        formatearFechaDisplay={formatearFechaDisplay}
      />
    </div>
  );
}
