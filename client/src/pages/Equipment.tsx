import { useState, useMemo } from 'react';
import Layout from '@/components/Layout';
import { useStore, type EquipmentStatus } from '@/lib/store';
import { canEditOperations } from '@shared/access';
import type { Equipment as EquipmentType } from '@shared/schema';
import { useEquipment, useCreateEquipment, useUpdateEquipment, useDeleteEquipment } from '@/lib/hooks';
import type { z } from 'zod';
import type { createEquipmentSchema, equipmentPatchSchema } from '@shared/requests';
import { ListState } from '@/components/ListState';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Plus, Trash2, Edit2, Wrench, CheckCircle2, 
  AlertTriangle, Folder, ChevronLeft, Search, X, FolderPlus
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

export default function Equipment() {
  const { currentUser } = useStore();
  const { toast } = useToast();
  const { data: equipmentList = [] as EquipmentType[], isLoading, isError, refetch } = useEquipment();

  // --- ESTADOS DE NAVEGACIÓN ---
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // --- MUTACIONES ---
  const createMutation = useCreateEquipment();
  const updateMutation = useUpdateEquipment();
  const deleteMutation = useDeleteEquipment();

  // --- ESTADOS DE UI (MODALES) ---
  const [isAdding, setIsAdding] = useState(false);
  const [editingItem, setEditingItem] = useState<EquipmentType | null>(null);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  
  // Estados para Carpetas
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [folderNewName, setFolderNewName] = useState("");
  const [isRenamingFolder, setIsRenamingFolder] = useState(false);
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);

  // Formulario Item
  const [name, setName] = useState("");
  const [category, setCategory] = useState(""); 
  const [notes, setNotes] = useState("");

  const canEdit = canEditOperations(currentUser ?? undefined);

  // --- LÓGICA DE AGRUPACIÓN ---
  const folders = useMemo(() => {
    const locations = new Set(equipmentList.map((item: EquipmentType) => item.location || "General"));
    return Array.from(locations).sort() as string[]; 
  }, [equipmentList]);

  // 🔥 AQUÍ ESTÁ EL CAMBIO: Forzar orden alfabético siempre
  const displayedItems = useMemo(() => {
    let items: EquipmentType[] = [];

    // 1. Filtrar
    if (searchQuery.trim()) {
        items = equipmentList.filter((i: EquipmentType) => i.name.toLowerCase().includes(searchQuery.toLowerCase()));
    } else if (currentFolder) {
        items = equipmentList.filter((i: EquipmentType) => (i.location || "General") === currentFolder);
    } else {
        return []; // Si no hay búsqueda ni carpeta, no mostramos items sueltos (solo carpetas)
    }

    // 2. Ordenar Alfabéticamente (A-Z) para evitar saltos
    return items.sort((a: EquipmentType, b: EquipmentType) => a.name.localeCompare(b.name));
    
  }, [equipmentList, currentFolder, searchQuery]);

  // --- HANDLERS ---

  const handleStatusChange = (id: string, newStatus: EquipmentStatus) => {
      const item = equipmentList.find((entry: EquipmentType) => entry.id === id);
      if (!item || item.status === newStatus) return;
      updateMutation.mutate({ id, updates: { status: newStatus } }, {
        onError: (error) => toast({ title: "Could not update status", description: error.message, variant: "destructive" }),
      });
  };

  const performRenameFolder = async () => {
    const trimmedName = folderNewName.trim();
    if (!editingFolder || !trimmedName || trimmedName === editingFolder) {
      setIsRenamingFolder(false); return;
    }
    const itemsToUpdate = equipmentList.filter((i: EquipmentType) => (i.location || "General") === editingFolder);
    setFolderBusy(true);
    try {
      for (const item of itemsToUpdate) {
          await updateMutation.mutateAsync({ id: item.id, updates: { location: trimmedName } });
      }
      setIsRenamingFolder(false);
      setEditingFolder(null);
      toast({ title: "Area Renamed", description: `${itemsToUpdate.length} equipment moved.` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      toast({ title: "Could not rename area", description: message, variant: "destructive" });
    } finally {
      setFolderBusy(false);
    }
  };

  const performDeleteFolder = async () => {
    if (!deletingFolder) return;
    const itemsToDelete = equipmentList.filter((i: EquipmentType) => (i.location || "General") === deletingFolder);
    setFolderBusy(true);
    try {
      for (const item of itemsToDelete) {
          await deleteMutation.mutateAsync(item.id);
      }
      setDeletingFolder(null);
      toast({ title: "Area Deleted", description: `Removed area and ${itemsToDelete.length} items.` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      toast({ title: "Could not delete area", description: message, variant: "destructive" });
    } finally {
      setFolderBusy(false);
    }
  };

  const handleOpenAdd = () => {
      setName("");
      setCategory(currentFolder === "General" ? "" : (currentFolder || "")); 
      setNotes("");
      setEditingItem(null);
      setIsAdding(true);
  };

  const handleOpenEdit = (item: EquipmentType) => {
      setName(item.name);
      setCategory(item.location || "");
      setNotes(item.notes || "");
      setEditingItem(item);
      setIsAdding(true);
  };

  const handleSave = (onSaved: () => void) => {
      const trimmedName = name.trim();
      if (!trimmedName) return;
      const location = category.trim() || "General";
      const onError = (error: Error) => {
        toast({ title: "Could not save equipment", description: error.message, variant: "destructive" });
      };
      const onSuccess = () => {
        toast({ title: "Equipment saved" });
        onSaved();
      };

      if (editingItem) {
          const updates: z.input<typeof equipmentPatchSchema> = {
            name: trimmedName,
            location,
            notes,
          };
          updateMutation.mutate({ id: editingItem.id, updates }, { onError, onSuccess });
      } else {
          const data: z.input<typeof createEquipmentSchema> = {
            name: trimmedName,
            location,
            notes,
            status: "Working",
          };
          createMutation.mutate(data, { onError, onSuccess });
      }
  };

  const handleDelete = (id: string) => {
      if (!window.confirm("Delete this equipment?")) return;
      deleteMutation.mutate(id, {
        onError: (error) => toast({ title: "Could not delete equipment", description: error.message, variant: "destructive" }),
        onSuccess: () => toast({ title: "Equipment deleted" }),
      });
  };

  const handleSaveNewFolderItem = () => {
     if (!category.trim() || !name.trim()) return;
     handleSave(() => setIsCreatingFolder(false));
  };

  const getFolderAlerts = (folderName: string) => {
      return equipmentList.filter((i: EquipmentType) => (i.location || "General") === folderName && i.status !== 'Working').length;
  };

  return (
    <Layout title={currentFolder ? currentFolder : "Equipment"} showBack={!currentFolder} 
      action={(currentFolder && canEdit) && (
          <motion.button type="button" aria-label="Add equipment" whileTap={{ scale: 0.9 }} onClick={handleOpenAdd} className="w-9 h-9 rounded-full bg-flow-yellow text-black flex items-center justify-center shadow-lg shadow-yellow-500/20">
            <Plus className="w-5 h-5" strokeWidth={3} />
          </motion.button>
      )}
    >
      <div className="mb-6 space-y-4">
        {currentFolder && (
             <button type="button" onClick={() => { setCurrentFolder(null); setSearchQuery(""); }} className="flex items-center text-muted-foreground hover:text-white text-sm font-medium transition-colors"><ChevronLeft className="w-4 h-4 mr-1" /> Back to Areas</button>
        )}
        <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input aria-label="Search equipment" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search equipment..." className="pl-9 pr-9 bg-black/20 border-white/10 h-10 rounded-xl focus-visible:ring-flow-yellow"/>
            {searchQuery && <button type="button" aria-label="Clear search" onClick={() => setSearchQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-white"><X className="w-4 h-4" /></button>}
        </div>
      </div>

      <ListState
        isLoading={isLoading}
        isError={isError}
        isEmpty={(currentFolder === null && searchQuery.length === 0 && equipmentList.length === 0 && !canEdit) || ((currentFolder !== null || searchQuery.length > 0) && displayedItems.length === 0)}
        emptyLabel="No equipment here yet."
        errorLabel="Equipment could not be loaded."
        onRetry={() => { void refetch(); }}
      >
      {!currentFolder && !searchQuery && (
          <div className="grid grid-cols-2 gap-4 pb-20">
            {folders.map((folderName: string, idx: number) => {
              const alertCount = getFolderAlerts(folderName);
              const itemCount = equipmentList.filter((i: EquipmentType) => (i.location || "General") === folderName).length;
              return (
                <motion.div key={folderName} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: idx * 0.05 }} className={cn("min-h-44 bg-card hover:bg-white/5 rounded-3xl p-4 border border-white/4 flex flex-col items-center justify-center gap-3 relative group shadow-lg", canEdit && "pt-14")}>
                    {canEdit && (
                        <div className="absolute top-2 right-2 flex gap-1 z-10">
                             <button type="button" aria-label={`Rename area ${folderName}`} onClick={() => { setEditingFolder(folderName); setFolderNewName(folderName); setIsRenamingFolder(true); }} className="p-2.5 bg-black/40 rounded-md text-white/70 hover:text-white"><Edit2 className="w-4 h-4"/></button>
                             <button type="button" aria-label={`Delete area ${folderName}`} onClick={() => setDeletingFolder(folderName)} className="p-2.5 bg-black/40 hover:bg-red-500/80 rounded-md text-white/70 hover:text-white"><Trash2 className="w-4 h-4"/></button>
                        </div>
                    )}
                    {alertCount > 0 && <div className="absolute top-3 left-3 bg-flow-red text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 shadow-lg animate-pulse z-10"><Wrench className="w-3 h-3" /> {alertCount}</div>}
                    <button type="button" onClick={() => setCurrentFolder(folderName)} className="flex flex-col items-center justify-center gap-3 w-full h-full">
                    <div className="w-14 h-14 rounded-full bg-yellow-500/10 text-yellow-400 flex items-center justify-center mb-1"><Folder className="w-7 h-7" /></div>
                    <div className="text-center"><span className="font-bold text-white text-sm block leading-tight mb-1">{folderName}</span><span className="text-[10px] text-muted-foreground font-medium bg-white/5 px-2 py-1 rounded-full">{itemCount} Items</span></div>
                    </button>
                </motion.div>
              );
            })}
            {canEdit && <motion.button type="button" whileTap={{ scale: 0.95 }} onClick={() => { setName(""); setCategory(""); setNotes(""); setEditingItem(null); setIsCreatingFolder(true); }} className="aspect-square bg-white/5 hover:bg-white/10 border-2 border-dashed border-white/10 rounded-3xl flex flex-col items-center justify-center gap-3 text-muted-foreground hover:text-white transition-colors"><div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center"><FolderPlus className="w-6 h-6" /></div><span className="text-xs font-bold uppercase tracking-wider">New Area</span></motion.button>}
          </div>
      )}

      {(currentFolder || searchQuery) && (
        <div className="space-y-3 pb-20">
            {/* Nota: He quitado AnimatePresence para evitar saltos raros al reordenar */}
            {displayedItems.map((item: EquipmentType) => (
                <motion.div 
                    key={item.id} 
                    // Eliminamos layout animations para que sea sólido como una roca al cambiar estado
                    className={cn(
                        "p-4 rounded-2xl border flex flex-col gap-3 transition-colors relative group bg-card", 
                        item.status === 'Broken' ? "border-red-500/30 bg-red-500/5" : 
                        item.status === 'Attention' ? "border-orange-500/30 bg-orange-500/5" : 
                        "border-white/5"
                    )}
                >
                    <div className="flex items-start gap-4">
                        <div className={cn(
                            "w-12 h-12 rounded-xl flex items-center justify-center shrink-0 text-xl border", 
                            item.status === 'Broken' ? "bg-red-500/10 border-red-500/20 text-red-500" : 
                            item.status === 'Attention' ? "bg-orange-500/10 border-orange-500/20 text-orange-500" : 
                            "bg-green-500/10 border-green-500/20 text-green-500"
                        )}>
                            {item.status === 'Broken' ? <AlertTriangle className="w-6 h-6" /> : 
                                item.status === 'Attention' ? <Wrench className="w-6 h-6" /> : 
                                <CheckCircle2 className="w-6 h-6" />}
                        </div>
                        
                        <div className="flex-1 min-w-0 pt-0.5">
                            <h3 className="font-bold text-white text-base line-clamp-2 wrap-break-word">{item.name}</h3>
                            {item.notes && <p className="text-xs text-muted-foreground mt-1 line-clamp-2 italic">"{item.notes}"</p>}
                        </div>

                        {canEdit && (
                            <div className="flex gap-2">
                                <button type="button" aria-label={`Edit ${item.name}`} onClick={() => handleOpenEdit(item)} className="p-2 bg-white/5 hover:bg-white/20 rounded-lg text-muted-foreground hover:text-white transition-colors"><Edit2 className="w-4 h-4" /></button>
                                <button type="button" aria-label={`Delete ${item.name}`} onClick={() => handleDelete(item.id)} className="p-2 bg-white/5 hover:bg-red-500/20 rounded-lg text-muted-foreground hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4" /></button>
                            </div>
                        )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 bg-black/20 p-1.5 rounded-xl">
                        {([
                            { id: 'Working', label: 'Working', color: 'bg-green-500 text-black', icon: CheckCircle2 },
                            { id: 'Attention', label: 'Maint.', color: 'bg-orange-500 text-black', icon: Wrench },
                            { id: 'Broken', label: 'Broken', color: 'bg-red-500 text-white', icon: AlertTriangle }
                        ] as const).map((opt) => (
                            <button
                                type="button"
                                key={opt.id}
                                aria-label={`Set ${item.name} to ${opt.label}`}
                                onClick={() => handleStatusChange(item.id, opt.id)}
                                className={cn(
                                    "min-h-11 py-2 rounded-lg text-[10px] font-bold uppercase transition-all flex items-center justify-center gap-1.5",
                                    item.status === opt.id 
                                        ? opt.color 
                                        : "text-muted-foreground hover:bg-white/5"
                                )}
                            >
                                {opt.id === item.status && <opt.icon className="w-3 h-3" />}
                                {opt.label}
                            </button>
                        ))}
                    </div>
                </motion.div>
            ))}
            
        </div>
      )}
      </ListState>

      {/* MODALES */}
      <Dialog open={isAdding} onOpenChange={setIsAdding}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>{editingItem ? 'Edit Info' : `Add to ${currentFolder || 'General'}`}</DialogTitle></DialogHeader>
          <div className="py-4 space-y-4">
             <div><label htmlFor="equipment-name" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Name</label><Input id="equipment-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rational Oven" className="bg-black/20 border-white/10" /></div>
             {editingItem && <div><label htmlFor="equipment-area" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Area (Folder)</label><Input id="equipment-area" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Area Name" className="bg-black/20 border-white/10" /></div>}
             <div><label htmlFor="equipment-notes" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Notes / Issues</label><Textarea id="equipment-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="bg-black/20 border-white/10 h-20 resize-none" /></div>
          </div>
          <DialogFooter><Button onClick={() => handleSave(() => setIsAdding(false))} disabled={createMutation.isPending || updateMutation.isPending} className="w-full bg-flow-yellow text-black font-bold">Save Changes</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isCreatingFolder} onOpenChange={setIsCreatingFolder}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>Create New Area</DialogTitle></DialogHeader>
          <div className="py-4 space-y-4">
             <div><label htmlFor="equipment-new-area" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Area Name</label><Input id="equipment-new-area" autoFocus value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Bar, Patio..." className="bg-black/20 border-white/10" /></div>
             <div><label htmlFor="equipment-first-item" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">First Equipment</label><Input id="equipment-first-item" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Coffee Machine" className="bg-black/20 border-white/10" /></div>
          </div>
          <DialogFooter><Button onClick={handleSaveNewFolderItem} disabled={createMutation.isPending || updateMutation.isPending} className="w-full bg-flow-yellow text-black font-bold">Create Area</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isRenamingFolder} onOpenChange={setIsRenamingFolder}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>Rename Area</DialogTitle></DialogHeader>
          <div className="py-4">
            <label htmlFor="equipment-rename-area" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Area name</label>
            <Input id="equipment-rename-area" autoFocus value={folderNewName} onChange={(e) => setFolderNewName(e.target.value)} className="bg-black/20 border-white/10"/>
          </div>
          <DialogFooter><Button onClick={performRenameFolder} disabled={folderBusy} className="w-full bg-white text-black font-bold">Update Name</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deletingFolder} onOpenChange={() => setDeletingFolder(null)}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6 text-center">
          <DialogHeader><DialogTitle className="text-red-500">Delete Area?</DialogTitle></DialogHeader>
          <p className="mb-4 text-sm text-muted-foreground">This will delete all equipment inside.</p>
          <DialogFooter><Button onClick={performDeleteFolder} disabled={folderBusy} className="w-full bg-red-500 text-white font-bold">Delete All</Button></DialogFooter>
        </DialogContent>
      </Dialog>

    </Layout>
  );
}