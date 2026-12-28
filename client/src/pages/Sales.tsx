import { useState, useMemo } from 'react';
import Layout from '@/components/Layout';
import { useMenu, useCreateSale, useSales, useInventoryLogs, useInventory, useWasteInventory, useWasteReport } from '@/lib/hooks';
import { WASTE_REASONS, type WasteReason } from '@shared/inventory';
import type { Inventory } from '@shared/schema';
import { ListState, LoadMore } from '@/components/ListState';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { 
  Minus, Plus, Save, Download, Calendar, BarChart3, 
  Folder, ChevronLeft, Search, ChefHat, LineChart, 
  History, Package, ArrowRightLeft
} from 'lucide-react';
import { useToast } from "@/hooks/use-toast"; 
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { 
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, 
  ComposedChart, Line, Legend 
} from 'recharts';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { formatMoney, formatQuantity } from '@/lib/format';

const SALES_TIME_ZONE = "America/Denver";

function zonedParts(value: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SALES_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day") };
}

function denverMonthKeys(anchor = new Date()): string[] {
  const { year, month } = zonedParts(anchor);
  const count = new Date(year, month, 0).getDate();
  const monthText = String(month).padStart(2, "0");
  return Array.from({ length: count }, (_, index) => `${year}-${monthText}-${String(index + 1).padStart(2, "0")}`);
}

function denverMonthPrefix(value: string | Date): string {
  const { year, month } = zonedParts(new Date(value));
  return `${year}-${String(month).padStart(2, "0")}`;
}

function calendarDate(isoDay: string): Date {
  const [year, month, day] = isoDay.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}


export default function Sales() {
  const { data: menu = [], isLoading: menuLoading, isError: menuError, refetch: refetchMenu } = useMenu();
  const { data: salesData, isLoading: salesLoading, isError: salesError, refetch: refetchSales } = useSales();
  const salesHistory = salesData?.sales ?? [];
  const logsQuery = useInventoryLogs();
  const inventoryLogs = logsQuery.data?.pages.flat() ?? []; 
  const { data: inventory = [] as Inventory[] } = useInventory();
  const createSaleMutation = useCreateSale();
  const wasteMutation = useWasteInventory();
  const wasteReportQuery = useWasteReport();
  const wasteReport = wasteReportQuery.data;
  const { toast } = useToast();
  const [wasteItemId, setWasteItemId] = useState("");
  const [wasteQty, setWasteQty] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteReason>("Expired");

  const [quantities, setQuantities] = useState<Record<string, number>>({});
  
  // --- ESTADOS DE VISTA ---
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [historyTab, setHistoryTab] = useState<'sales' | 'inventory'>('sales');

  // --- ANÁLISIS ---
  const [analysisSearch, setAnalysisSearch] = useState("");
  const [selectedDishId, setSelectedDishId] = useState<string | null>(null);

  // 1. Obtener carpetas
  const folders = useMemo(() => {
    const categories = new Set(menu.map((item: any) => item.category).filter(Boolean));
    return Array.from(categories).sort() as string[]; 
  }, [menu]);

  // 2. Items Input
  const displayedItems = useMemo(() => {
    if (currentFolder) return menu.filter((item: any) => item.category === currentFolder);
    return menu.filter((item: any) => !item.category);
  }, [menu, currentFolder]);

  const monthKeys = useMemo(() => denverMonthKeys(), []);
  const monthPrefix = monthKeys[0]?.slice(0, 7) ?? "";

  const currentMonthSalesList = useMemo(() => {
    return salesHistory.filter((sale) => denverMonthPrefix(sale.date) === monthPrefix);
  }, [salesHistory, monthPrefix]);

  const generalChartData = useMemo(() => {
    const byDay = new Map((salesData?.daily ?? []).map((row) => [row.date, row.quantity]));
    return monthKeys.map((key) => {
      const label = calendarDate(key);
      return {
        date: format(label, "d"),
        fullDate: format(label, "MMM d"),
        sales: byDay.get(key) ?? 0,
      };
    });
  }, [monthKeys, salesData]);

  const selectedDish = useMemo(() => menu.find((item) => item.id === selectedDishId), [menu, selectedDishId]);

  const itemAnalysisData = useMemo(() => {
    if (!selectedDish) return [];
    const byDay = new Map(
      (salesData?.dailyByItem ?? [])
        .filter((row) => row.menuItemId === selectedDishId)
        .map((row) => [row.date, row.quantity]),
    );
    return monthKeys.map((key) => {
      const label = calendarDate(key);
      const dailyQty = byDay.get(key) ?? 0;
      const dataPoint: Record<string, string | number> = {
        date: format(label, "d"),
        fullDate: format(label, "MMM d"),
        Sales: dailyQty,
      };
      for (const ingredient of selectedDish.ingredients) {
        dataPoint[ingredient.name] = dailyQty * ingredient.quantity;
      }
      return dataPoint;
    });
  }, [selectedDish, salesData, selectedDishId, monthKeys]);

  const LINE_COLORS = ["#FF6B6B", "#4ECDC4", "#FFE66D", "#A855F7", "#FF9F43"];

  // --- HANDLERS ---
  const updateQty = (id: string, delta: number) => setQuantities(prev => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) + delta) }));
  const handleInputChange = (id: string, val: string) => setQuantities(prev => ({ ...prev, [id]: Math.min(10_000, Math.max(0, parseInt(val, 10) || 0)) }));
  const getDishName = (id: string) => menu.find((m: any) => m.id === id)?.name || 'Deleted dish';
  const formatTime = (dateString: string | Date) => new Date(dateString).toLocaleString('en-US', { timeZone: SALES_TIME_ZONE, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const downloadPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18); doc.text("Transaction Report", 14, 22);
    
    if(historyTab === 'sales') {
        const monthTotal = (salesData?.daily ?? [])
          .filter((row) => row.date.startsWith(monthPrefix))
          .reduce((sum, row) => sum + row.quantity, 0);
        doc.text("Type: Menu Sales", 14, 30);
        doc.setFontSize(12);
        doc.text(`Month total: ${monthTotal}`, 14, 38);
        const tableData = currentMonthSalesList.map((sale) => [formatTime(sale.date), getDishName(sale.menuItemId ?? ""), sale.quantitySold]);
        autoTable(doc, { head: [['Date', 'Menu Item', 'Qty Sold']], body: tableData, startY: 46 });
    } else {
        doc.text("Type: Inventory Log", 14, 30);
        // Aquí ajustamos las cabeceras para que sean sobre INVENTARIO
        const tableData = inventoryLogs.map((log) => [
          formatTime(log.date),
          log.itemName,
          log.change > 0 ? `+${formatQuantity(log.change)}` : formatQuantity(log.change),
          log.reason,
          log.cost != null ? formatMoney(log.cost) : "",
          log.user,
        ]);
        autoTable(doc, { head: [['Date', 'Stock Item', 'Adjustment', 'Reason', 'Cost', 'User']], body: tableData, startY: 40 });
    }
    doc.save(`Report_${monthPrefix}.pdf`);
  };

  const handleWaste = () => {
    const quantity = parseFloat(wasteQty);
    if (!wasteItemId || !Number.isFinite(quantity) || quantity <= 0) {
      toast({ title: "Choose an item and a waste quantity", variant: "destructive" });
      return;
    }
    wasteMutation.mutate({ id: wasteItemId, data: { quantity, reason: wasteReason } }, {
      onError: (error) => toast({ title: "Could not record waste", description: error.message, variant: "destructive" }),
      onSuccess: () => {
        setWasteQty("");
        toast({ title: "Waste recorded" });
      },
    });
  };

  const handleSubmit = async () => {
    const lines = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([menuItemId, quantitySold]) => ({ menuItemId, quantitySold }));
    if (lines.length === 0) return;
    try {
      await createSaleMutation.mutateAsync({ lines });
      setQuantities({});
      toast({ title: "Sales Recorded", description: `${lines.length} ${lines.length === 1 ? "dish" : "dishes"} recorded.`, variant: "default" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to record sale";
      toast({ title: "Sale failed", description: message, variant: "destructive" });
    }
  };

  return (
    <Layout title="Sales & Analytics" showBack={true}>
      <div className="space-y-8 pb-24">
        {/* === SECTION 1: DISH PERFORMANCE === */}
        <section className="bg-black/20 rounded-3xl border border-white/5 overflow-hidden">
            <div className="p-5 border-b border-white/5 flex flex-col gap-4">
                <div className="flex items-center gap-2">
                    <div className="p-2 bg-purple-500/10 rounded-lg text-purple-400"><LineChart className="w-5 h-5" /></div>
                    <div><h3 className="font-bold text-white">Dish Performance</h3><p className="text-xs text-muted-foreground">Sales & Usage for {new Intl.DateTimeFormat("en-US", { timeZone: SALES_TIME_ZONE, month: "long" }).format(new Date())}</p></div>
                </div>
                <div className="relative z-20">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input aria-label="Search menu item" value={analysisSearch} onChange={(e) => { setAnalysisSearch(e.target.value); setSelectedDishId(null); }} onFocus={() => setSelectedDishId(null)} placeholder="Search menu item..." className="pl-9 bg-black/40 border-white/10 h-11 rounded-xl" />
                    {analysisSearch && !selectedDishId && (
                        <div className="absolute top-12 left-0 right-0 bg-[#1C1C1E] border border-white/10 rounded-xl shadow-2xl max-h-48 overflow-y-auto z-50">
                            {menu.filter((m: any) => m.name.toLowerCase().includes(analysisSearch.toLowerCase())).map((dish: any) => (
                                <button type="button" key={dish.id} onClick={() => { setSelectedDishId(dish.id); setAnalysisSearch(dish.name); }} className="w-full text-left px-4 py-3 hover:bg-white/5 flex items-center gap-3 transition-colors border-b border-white/5 last:border-0">
                                    <ChefHat className="w-4 h-4 text-muted-foreground" /><span className="text-sm font-bold text-white">{dish.name}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {selectedDishId && itemAnalysisData.length > 0 && (
                <div className="p-4 h-[300px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={itemAnalysisData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                            <XAxis dataKey="date" stroke="#666" fontSize={10} tickLine={false} axisLine={false} />
                            <YAxis yAxisId="left" stroke="#888" fontSize={10} tickLine={false} axisLine={false} />
                            <YAxis yAxisId="right" orientation="right" hide />
                            <Tooltip labelFormatter={(label, payload) => payload[0]?.payload.fullDate} contentStyle={{ backgroundColor: '#1C1C1E', borderColor: 'rgba(255,255,255,0.1)', color: '#fff', borderRadius: '12px' }} itemStyle={{ fontSize: '12px', padding: 0 }} />
                            <Legend wrapperStyle={{ paddingTop: '10px', fontSize: '10px' }} />
                            <Bar yAxisId="left" dataKey="Sales" fill="#4ADE80" radius={[2, 2, 0, 0]} barSize={10} />
                            {selectedDish?.ingredients?.map((ing: any, idx: number) => (
                                <Line key={ing.id} yAxisId="right" type="monotone" dataKey={ing.name} stroke={LINE_COLORS[idx % LINE_COLORS.length]} strokeWidth={2} dot={false} />
                            ))}
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>
            )}
            {!selectedDishId && <div className="h-[200px] flex flex-col items-center justify-center text-muted-foreground opacity-30 gap-2"><BarChart3 className="w-10 h-10" /><p className="text-xs">Select a dish to see analysis</p></div>}
        </section>

        {/* === SECTION 2: INPUT SALES === */}
        <section className="space-y-4">
          <h3 className="font-bold text-white text-lg">Quick Sales Entry</h3>
          <div>
            {currentFolder ? (
               <button type="button" onClick={() => setCurrentFolder(null)} className="flex items-center text-muted-foreground hover:text-white text-sm font-medium transition-colors mb-4"><ChevronLeft className="w-4 h-4 mr-1" /> Back to Categories</button>
            ) : (
                <div className="flex items-center gap-2 mb-4 text-muted-foreground text-sm"><Folder className="w-4 h-4" /> <span>Browse Menu</span></div>
            )}
            <ListState
              isLoading={menuLoading}
              isError={menuError}
              isEmpty={menu.length === 0 || (currentFolder !== null && displayedItems.length === 0)}
              emptyLabel="No menu items yet."
              errorLabel="Menu could not be loaded."
              onRetry={() => { void refetchMenu(); }}
            >
            {!currentFolder && (
              <div className="grid grid-cols-2 gap-3 mb-6">
                {folders.map((folderName, idx) => (
                  <motion.button type="button" key={folderName} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: idx * 0.05 }} onClick={() => setCurrentFolder(folderName)} className="bg-card hover:bg-white/5 cursor-pointer rounded-[20px] p-4 border border-white/4 flex flex-col items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-teal-500/10 text-teal-400 flex items-center justify-center"><Folder className="w-6 h-6" /></div>
                    <span className="font-bold text-white truncate w-full text-center">{folderName}</span>
                  </motion.button>
                ))}
              </div>
            )}
            {displayedItems.length > 0 && (
                <div className="space-y-3">
                    {displayedItems.map((dish: any) => (
                    <div key={dish.id} className="bg-card p-4 rounded-2xl border border-white/5 flex items-center justify-between">
                        <div className="flex-1 pr-4"><h4 className="font-bold text-white truncate">{dish.name}</h4><span className="text-[10px] text-muted-foreground bg-white/5 px-2 py-0.5 rounded uppercase">{dish.category || 'Uncategorized'}</span></div>
                        <div className="flex items-center gap-3 bg-black/40 p-1.5 rounded-xl border border-white/10">
                        <button type="button" aria-label={`Decrease ${dish.name}`} onClick={() => updateQty(dish.id, -1)} className="w-9 h-9 flex items-center justify-center rounded-lg bg-white/5 text-white hover:bg-white/10 active:scale-90 transition"><Minus className="w-4 h-4" /></button>
                        <Input type="number" aria-label={`${dish.name} quantity`} className="w-12 h-8 bg-transparent border-none text-center font-bold text-lg p-0 focus-visible:ring-0 text-white" value={quantities[dish.id] || ""} placeholder="0" onChange={(e) => handleInputChange(dish.id, e.target.value)} />
                        <button type="button" aria-label={`Increase ${dish.name}`} onClick={() => updateQty(dish.id, 1)} className="w-9 h-9 flex items-center justify-center rounded-lg bg-flow-green text-black hover:bg-flow-green/90 active:scale-90 transition shadow-lg shadow-flow-green/20"><Plus className="w-4 h-4 stroke-[3px]" /></button>
                        </div>
                    </div>
                    ))}
                </div>
            )}
            </ListState>
          </div>
          <Button onClick={handleSubmit} className="w-full bg-white text-black font-bold h-14 rounded-2xl shadow-xl text-lg hover:bg-gray-200 active:scale-95 flex items-center justify-center gap-2" disabled={createSaleMutation.isPending || Object.values(quantities).every(q => q === 0)}>
            {createSaleMutation.isPending ? "Processing..." : (<> <Save className="w-5 h-5" /> Save Sales </>)}
          </Button>
        </section>

        <section className="bg-black/20 rounded-3xl border border-white/5 p-5 space-y-4">
          <div>
            <h3 className="font-bold text-white">Record waste</h3>
            <p className="text-xs text-muted-foreground">Waste deducts stock and recalculates the item status.</p>
          </div>
          <div className="grid grid-cols-1 gap-3">
            <select
              aria-label="Inventory item"
              className="w-full h-10 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-base md:text-sm text-white"
              value={wasteItemId}
              onChange={(e) => setWasteItemId(e.target.value)}
            >
              <option className="bg-[#1C1C1E]" value="">Select inventory item</option>
              {inventory.map((item: Inventory) => (
                <option className="bg-[#1C1C1E]" key={item.id} value={item.id}>
                  {item.name} ({formatQuantity(item.quantity)} {item.unit})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <Input type="number" aria-label="Waste quantity" value={wasteQty} onChange={(e) => setWasteQty(e.target.value)} placeholder="Quantity" className="bg-black/20 border-white/10" />
              <select
                aria-label="Waste reason"
                className="w-full h-10 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-base md:text-sm text-white"
                value={wasteReason}
                onChange={(e) => setWasteReason(e.target.value as WasteReason)}
              >
                {WASTE_REASONS.map((reason) => (
                  <option className="bg-[#1C1C1E]" key={reason} value={reason}>{reason}</option>
                ))}
              </select>
            </div>
            <Button onClick={handleWaste} disabled={wasteMutation.isPending} className="w-full bg-flow-red text-white font-bold">
              Save waste
            </Button>
          </div>
        </section>

        <section className="bg-black/20 rounded-3xl border border-white/5 p-5 space-y-4">
          <div>
            <h3 className="font-bold text-white">Waste report</h3>
            <p className="text-xs text-muted-foreground">Totals from recorded waste, grouped by reason and item.</p>
          </div>
          <ListState
            isLoading={wasteReportQuery.isLoading}
            isError={wasteReportQuery.isError}
            isEmpty={!wasteReport || wasteReport.byReason.length === 0}
            emptyLabel="No waste recorded yet."
            errorLabel="Waste report could not be loaded."
            onRetry={() => { void wasteReportQuery.refetch(); }}
          >
            {wasteReport && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Waste records</p>
                    <p className="text-lg font-bold text-white">{wasteReport.byReason.reduce((sum, row) => sum + row.count, 0)}</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Waste cost</p>
                    <p className="text-lg font-bold text-flow-yellow">{formatMoney(wasteReport.totalCost)}</p>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase text-muted-foreground">By reason</p>
                  {wasteReport.byReason.map((row) => (
                    <div key={row.reason} className="flex items-center justify-between text-sm text-white">
                      <span>{row.reason}</span>
                      <span className="text-muted-foreground">{row.count} {row.count === 1 ? "record" : "records"} · {formatMoney(row.cost)}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase text-muted-foreground">By item</p>
                  {wasteReport.byItem.map((row) => (
                    <div key={`${row.inventoryItemId ?? "none"}-${row.itemName}`} className="flex items-center justify-between text-sm text-white">
                      <span>{row.itemName}</span>
                      <span className="text-muted-foreground">{formatQuantity(row.quantity)} {inventory.find((item: Inventory) => item.id === row.inventoryItemId)?.unit} · {formatMoney(row.cost)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </ListState>
        </section>

        {/* === SECTION 3: TRANSACTION HISTORY === */}
        <section className="pt-6 border-t border-white/10 space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-xl text-white">Transaction History</h3>
            <Button variant="outline" size="sm" onClick={downloadPDF} className="border-white/10 bg-white/5 hover:bg-white/10 text-white gap-2">
              <Download className="w-4 h-4" /> PDF
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Times shown in Denver time.</p>

          {/* Gráfico General (Solo ventas) */}
          {historyTab === 'sales' && !salesLoading && !salesError && (
             <div className="bg-black/20 p-4 rounded-2xl border border-white/5 h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={generalChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                        <XAxis dataKey="date" stroke="#666" fontSize={10} tickLine={false} axisLine={false} interval={2} />
                        <Tooltip labelFormatter={(label, payload) => payload[0]?.payload.fullDate} cursor={{fill: 'rgba(255,255,255,0.05)'}} contentStyle={{ backgroundColor: '#1C1C1E', borderColor: 'rgba(255,255,255,0.1)', color: '#fff', borderRadius: '12px' }} />
                        <Bar dataKey="sales" fill="#00E676" radius={[4, 4, 0, 0]} />
                    </BarChart>
                </ResponsiveContainer>
             </div>
          )}

          {/* PESTAÑAS Y TABLA */}
          <div className="space-y-4">
             <div className="flex p-1 bg-black/40 rounded-xl border border-white/10 w-full">
                <button 
                  type="button"
                  onClick={() => setHistoryTab('sales')}
                  className={cn("px-4 py-2 rounded-lg text-sm font-bold transition-all flex items-center gap-2 flex-1 justify-center", historyTab === 'sales' ? "bg-flow-green text-black shadow-lg" : "text-muted-foreground hover:text-white")}
                >
                    <BarChart3 className="w-4 h-4" /> Sales
                </button>
                <button 
                  type="button"
                  onClick={() => setHistoryTab('inventory')}
                  className={cn("px-4 py-2 rounded-lg text-sm font-bold transition-all flex items-center gap-2 flex-1 justify-center", historyTab === 'inventory' ? "bg-blue-500 text-white shadow-lg" : "text-muted-foreground hover:text-white")}
                >
                    <Package className="w-4 h-4" /> Stock log
                </button>
             </div>

             <ListState
               isLoading={historyTab === "sales" ? salesLoading : logsQuery.isLoading}
               isError={historyTab === "sales" ? salesError : logsQuery.isError}
               isEmpty={historyTab === "sales" ? currentMonthSalesList.length === 0 : inventoryLogs.length === 0}
               emptyLabel={historyTab === "sales" ? "No sales yet." : "No inventory logs yet."}
               errorLabel={historyTab === "sales" ? "Sales could not be loaded." : "Inventory logs could not be loaded."}
               onRetry={() => { void (historyTab === "sales" ? refetchSales() : logsQuery.refetch()); }}
             >
             <div className="bg-black/20 rounded-xl border border-white/5 overflow-hidden min-h-[300px]">
                <div className="max-h-[400px] overflow-y-auto">
                    <table className="w-full text-sm text-left">
                    <thead className="text-xs uppercase bg-white/5 text-muted-foreground sticky top-0 backdrop-blur-md z-10">
                        {historyTab === 'sales' ? (
                            <tr><th className="px-4 py-3">Time</th><th className="px-4 py-3">Menu Item</th><th className="px-4 py-3 text-right">Sold</th></tr>
                        ) : (
                            <tr><th className="px-4 py-3">Time</th><th className="px-4 py-3">Stock Item / Reason</th><th className="px-4 py-3 text-right">Adj.</th></tr>
                        )}
                    </thead>
                    <tbody className="divide-y divide-white/5">
                        {historyTab === 'sales' ? (
                            currentMonthSalesList.map((sale) => (
                                <tr key={sale.id} className="hover:bg-white/5 transition-colors">
                                    <td className="px-4 py-3 text-white/60 font-mono text-xs">{formatTime(sale.date)}</td>
                                    <td className="px-4 py-3 font-medium text-white">{getDishName(sale.menuItemId ?? "")}</td>
                                    <td className="px-4 py-3 text-right font-bold text-flow-green">+{sale.quantitySold}</td>
                                </tr>
                            ))
                        ) : (
                            inventoryLogs.map((log) => (
                                <tr key={log.id} className="hover:bg-white/5 transition-colors">
                                    <td className="px-4 py-3 text-white/60 font-mono text-xs w-32">{formatTime(log.date)}</td>
                                    <td className="px-4 py-3">
                                        <div className="font-bold text-white">{log.itemName}</div>
                                        <div className="flex flex-wrap items-center gap-2 mt-1">
                                            <span className="text-[10px] bg-white/10 px-1.5 py-0.5 rounded text-white/70 uppercase tracking-wider">{log.reason}</span>
                                            {log.cost != null && log.cost > 0 && (
                                              <span className="text-[10px] text-flow-yellow">{formatMoney(log.cost)}</span>
                                            )}
                                            <span className="text-[10px] text-muted-foreground flex items-center gap-1"><History className="w-3 h-3" /> {log.user}</span>
                                        </div>
                                    </td>
                                    <td className={cn("px-4 py-3 text-right font-bold text-lg", log.change > 0 ? "text-blue-400" : "text-red-400")}>
                                        {log.change > 0 ? `+${formatQuantity(log.change)}` : formatQuantity(log.change)}
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                    </table>
                </div>
             </div>
             </ListState>
             {historyTab === "inventory" && (
               <LoadMore
                 hidden={!logsQuery.hasNextPage}
                 pending={logsQuery.isFetchingNextPage}
                 onClick={() => { void logsQuery.fetchNextPage(); }}
               />
             )}
          </div>
        </section>
      </div>
    </Layout>
  );
}