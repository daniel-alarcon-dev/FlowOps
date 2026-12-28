import { useState, useMemo } from 'react';
import Layout from '@/components/Layout';
import { useStore } from '@/lib/store';
import { useInventory, useUpdateInventory, useCreateInventory, useDeleteInventory, useWasteInventory } from '@/lib/hooks';
import { ListState } from '@/components/ListState';
import type { Inventory as InventoryType } from '@shared/schema';
import { canDeleteInventory, canEditOperations, isUnit, UNITS, type Unit } from '@shared/access';
import { WASTE_REASONS, type WasteReason } from '@shared/inventory';
import { cn } from '@/lib/utils';
import { formatMoney, formatQuantity } from '@/lib/format';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Trash2, Folder, ChevronLeft, Package, FolderPlus, Edit2, Search, X, FolderOpen, Link as LinkIcon, ImageOff } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";

const unitLabels: Partial<Record<Unit, string>> = {
  units: "Units (ea)",
  btl: "Bottle",
  gal: "Gallon (gal)",
  qt: "Quart (qt)",
  pt: "Pint (pt)",
  "fl oz": "Fluid Oz (fl oz)",
  lb: "Pound (lb)",
  oz: "Ounce (oz)",
  kg: "Kilogram (kg)",
  g: "Gram (g)",
  L: "Liter (L)",
  ml: "Milliliter (ml)",
};

// --- CEREBRO DE EMOJIS AUTOMÁTICOS 🧠 ---
const getAutoEmoji = (name: string): string => {
    const n = name.toLowerCase();
    if (n.includes('burger') || n.includes('patty') || n.includes('beef')) return '🍔';
    if (n.includes('fry') || n.includes('fries')) return '🍟';
    if (n.includes('soda') || n.includes('coke') || n.includes('pepsi') || n.includes('drink')) return '🥤';
    if (n.includes('beer') || n.includes('cerveza')) return '🍺';
    if (n.includes('wine')) return '🍷';
    if (n.includes('water')) return '💧';
    if (n.includes('pizza')) return '🍕';
    if (n.includes('salad') || n.includes('lettuce')) return '🥗';
    if (n.includes('chicken')) return '🍗';
    if (n.includes('bacon')) return '🥓';
    if (n.includes('cheese')) return '🧀';
    if (n.includes('egg')) return '🥚';
    if (n.includes('tomato')) return '🍅';
    if (n.includes('onion')) return '🧅';
    if (n.includes('sauce') || n.includes('ketchup')) return '🥫';
    if (n.includes('ice') || n.includes('cream')) return '🍦';
    if (n.includes('coffee')) return '☕';
    return '📦'; 
};

export default function Inventory({ categoryColor = '#4CAF50' }: { categoryColor?: string }) {
  const { currentUser } = useStore();
  const { toast } = useToast();
  const { data: rawInventory = [] as InventoryType[], isLoading, isError, refetch } = useInventory();

  // --- ESTADOS ---
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  
  // Acciones
  const updateMutation = useUpdateInventory();
  const createMutation = useCreateInventory();
  const deleteMutation = useDeleteInventory();
  const wasteMutation = useWasteInventory();

  // Estados UI
  const [wasteItem, setWasteItem] = useState<InventoryType | null>(null);
  const [wasteQty, setWasteQty] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteReason>("Expired");
  const [isChoiceOpen, setIsChoiceOpen] = useState(false);
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [isAddingFolder, setIsAddingFolder] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryType | null>(null);
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [isRenamingFolder, setIsRenamingFolder] = useState(false);
  const [folderNewName, setFolderNewName] = useState("");
  const [newFolderName, setNewFolderName] = useState("");
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);

  // Formulario Item
  const [newItemName, setNewItemName] = useState("");
  const [newItemIcon, setNewItemIcon] = useState("📦");
  const [newItemQty, setNewItemQty] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("units");
  const [newItemCost, setNewItemCost] = useState("");
  const [newItemMinStock, setNewItemMinStock] = useState("");
  const [folderBusy, setFolderBusy] = useState(false);

  const canEdit = canEditOperations(currentUser ?? undefined);
  const canDelete = canDeleteInventory(currentUser ?? undefined);

  const openItemForm = (item: InventoryType | null) => {
    setEditingItem(item);
    setNewItemName(item?.name ?? "");
    setNewItemIcon(item?.emoji ?? "📦");
    setNewItemQty(item ? String(item.quantity) : "");
    setNewItemUnit(item?.unit || "units");
    setNewItemCost(item ? String(item.costPerUnit ?? 0) : "");
    setNewItemMinStock(item ? String(item.minStock ?? 0) : "");
    setImageError(false);
    setIsAddingItem(true);
  };

  // --- FILTRADO ---
  const itemsInCurrentPath = useMemo(() => {
    let items = rawInventory.filter((i: InventoryType) => {
      if (!currentPath) return !i.category;
      return i.category === currentPath;
    });

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      items = rawInventory.filter((i: InventoryType) => {
        const inPath = !currentPath || i.category === currentPath || i.category?.startsWith(currentPath + '/');
        return inPath && i.name.toLowerCase().includes(query);
      });
    }
    return items.sort((a: InventoryType, b: InventoryType) => a.name.localeCompare(b.name));
  }, [rawInventory, currentPath, searchQuery]);

  const visibleFolders = useMemo(() => {
    if (searchQuery.trim()) return [];
    const subFolders = new Set<string>();
    rawInventory.forEach((item: InventoryType) => {
      if (!item.category) return;
      if (!currentPath) {
        subFolders.add(item.category.split('/')[0]);
      } else if (item.category.startsWith(currentPath + '/')) {
        subFolders.add(item.category.slice(currentPath.length + 1).split('/')[0]);
      }
    });
    return Array.from(subFolders).sort();
  }, [rawInventory, currentPath, searchQuery]);

  // --- HANDLERS ---
  const handleBack = () => {
    setSearchQuery("");
    if (!currentPath) return;
    const parts = currentPath.split('/');
    parts.pop();
    setCurrentPath(parts.length > 0 ? parts.join('/') : null);
  };

  const handleEnterFolder = (folderName: string) => {
    setSearchQuery("");
    setCurrentPath(currentPath ? `${currentPath}/${folderName}` : folderName);
  };

  const performRenameFolder = async () => {
    const trimmedName = folderNewName.trim();
    if (!editingFolder || !trimmedName || trimmedName === editingFolder) {
      setIsRenamingFolder(false); return;
    }
    const oldPath = currentPath ? `${currentPath}/${editingFolder}` : editingFolder;
    const newPath = currentPath ? `${currentPath}/${trimmedName}` : trimmedName;
    const items = rawInventory.filter((i: InventoryType) => i.category && (i.category === oldPath || i.category.startsWith(oldPath + '/')));

    setFolderBusy(true);
    try {
      for (const item of items) {
        await updateMutation.mutateAsync({ id: item.id, updates: { category: item.category!.replace(oldPath, newPath) } });
      }
      setIsRenamingFolder(false);
      setEditingFolder(null);
      toast({ title: "Folder Renamed", description: `${items.length} items updated.` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      toast({ title: "Could not rename folder", description: message, variant: "destructive" });
    } finally {
      setFolderBusy(false);
    }
  };

  const performDeleteFolder = async () => {
    if (!deletingFolder) return;
    const path = currentPath ? `${currentPath}/${deletingFolder}` : deletingFolder;
    const items = rawInventory.filter((i: InventoryType) => i.category && (i.category === path || i.category.startsWith(path + '/')));
    setFolderBusy(true);
    try {
      for (const item of items) await deleteMutation.mutateAsync(item.id);
      setDeletingFolder(null);
      toast({ title: "Folder Deleted", description: `${items.length} items deleted.` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      toast({ title: "Could not delete folder", description: message, variant: "destructive" });
    } finally {
      setFolderBusy(false);
    }
  };

  const handleSaveItem = () => {
    const itemName = newItemName.trim();
    if (!itemName) return;
    const parsedQty = parseFloat(newItemQty);
    const parsedCost = parseFloat(newItemCost);
    const parsedMinStock = parseFloat(newItemMinStock);
    if (
      (Number.isFinite(parsedQty) && parsedQty < 0)
      || (Number.isFinite(parsedCost) && parsedCost < 0)
      || (Number.isFinite(parsedMinStock) && parsedMinStock < 0)
    ) {
      toast({ title: "Quantity, cost, and minimum stock cannot be negative", variant: "destructive" });
      return;
    }
    const newQty = Number.isFinite(parsedQty) ? parsedQty : 0;
    const unit = isUnit(newItemUnit) ? newItemUnit : undefined;
    if (!unit && newItemUnit !== editingItem?.unit) {
      toast({ title: "Select a valid unit", variant: "destructive" });
      return;
    }

    const data = {
      name: itemName,
      emoji: newItemIcon,
      quantity: newQty,
      unit,
      costPerUnit: Number.isFinite(parsedCost) ? parsedCost : 0,
      minStock: Number.isFinite(parsedMinStock) ? parsedMinStock : 0,
    };

    const closeForm = () => {
      setIsAddingItem(false);
      setImageError(false);
    };
    const onError = (error: Error) => {
      toast({ title: "Could not save item", description: error.message, variant: "destructive" });
    };

    if (editingItem) {
      const quantityChanged = newQty !== (editingItem.quantity ?? 0);
      const diff = newQty - (editingItem.quantity ?? 0);
      updateMutation.mutate({
        id: editingItem.id,
        updates: quantityChanged ? data : {
          name: data.name,
          emoji: data.emoji,
          unit: data.unit,
          costPerUnit: data.costPerUnit,
          minStock: data.minStock,
        },
      }, {
        onError,
        onSuccess: () => {
          if (diff > 0) toast({ title: "Restock Logged", description: `Added +${diff} to logs.` });
          else toast({ title: "Item saved" });
          closeForm();
        },
      });
    } else {
      createMutation.mutate({ ...data, category: currentPath || undefined }, {
        onError,
        onSuccess: () => {
          toast({ title: "Item saved" });
          closeForm();
        },
      });
    }
  };

  const handleCreateFolder = () => {
    const folderName = newFolderName.trim();
    if (folderName) {
      setCurrentPath(currentPath ? `${currentPath}/${folderName}` : folderName);
      setIsAddingFolder(false);
      setNewFolderName("");
      setTimeout(() => {
          openItemForm(null);
      }, 300);
    }
  };

  const submitWaste = () => {
    if (!wasteItem) return;
    const quantity = parseFloat(wasteQty);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast({ title: "Enter a waste quantity", variant: "destructive" });
      return;
    }
    wasteMutation.mutate({ id: wasteItem.id, data: { quantity, reason: wasteReason } }, {
      onError: (error) => toast({ title: "Could not record waste", description: error.message, variant: "destructive" }),
      onSuccess: () => {
        setWasteItem(null);
        setWasteQty("");
        setWasteReason("Expired");
        toast({ title: "Waste recorded", description: `${wasteItem.name} stock was updated.` });
      },
    });
  };

  const handleNameBlur = () => {
    if (newItemIcon === "📦" || newItemIcon === "") {
        setNewItemIcon(getAutoEmoji(newItemName));
    }
  };

  const renderItemIcon = (iconStr: string, isPreview = false) => {
      const isUrl = iconStr && (iconStr.startsWith('http') || iconStr.startsWith('data:image'));
      if (isUrl) {
          if (isPreview && imageError) {
              return <ImageOff className="w-8 h-8 text-muted-foreground opacity-50" />;
          }
          return (
              <img 
                src={iconStr} 
                alt="icon" 
                className="w-full h-full object-cover"
                onError={() => isPreview ? setImageError(true) : null}
              />
          );
      }
      return <span className="text-4xl">{iconStr || '📦'}</span>;
  };

  return (
    <Layout
      title={currentPath ? currentPath.split('/').pop() : "Inventory"}
      showBack={!currentPath}
      action={canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <motion.button type="button" aria-label="Add inventory item" whileTap={{ scale: 0.9 }} className="w-9 h-9 rounded-full flex items-center justify-center shadow-lg text-black" style={{ backgroundColor: categoryColor }}>
              <Plus className="w-5 h-5" strokeWidth={3} />
            </motion.button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="bg-[#1C1C1E] border-white/10 text-white">
            <DropdownMenuItem onClick={() => { openItemForm(null); }}>
              <Package className="w-4 h-4 mr-2 text-flow-green"/> New Product
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setIsAddingFolder(true)}>
              <FolderPlus className="w-4 h-4 mr-2 text-flow-yellow"/> New Folder
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    >
      <div className="mb-6 space-y-2">
         {currentPath && (
             <div className="flex items-center justify-between">
                 <button type="button" onClick={handleBack} className="flex items-center text-muted-foreground hover:text-white text-sm font-medium transition-colors mb-2">
                    <ChevronLeft className="w-4 h-4 mr-1" /> Back
                 </button>
                 <div className="text-xs text-muted-foreground px-1 flex items-center gap-1">
                     <FolderOpen className="w-3 h-3" /> <span>/ {currentPath.replaceAll('/', ' / ')}</span>
                 </div>
             </div>
         )}
         <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input aria-label="Search inventory" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search..." className="pl-9 bg-black/20 border-white/10 h-10 rounded-xl" />
            {searchQuery && <button type="button" aria-label="Clear search" onClick={() => setSearchQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"><X className="w-4 h-4"/></button>}
         </div>
      </div>

      <ListState
        isLoading={isLoading}
        isError={isError}
        isEmpty={itemsInCurrentPath.length === 0 && visibleFolders.length === 0}
        emptyLabel="Nothing here yet."
        errorLabel="Inventory could not be loaded."
        onRetry={() => { void refetch(); }}
      >
      <AnimatePresence mode="wait">
        <motion.div
            key={currentPath || 'root'} // Esto fuerza a que la vista antigua desaparezca ANTES de que la nueva entre
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.2 }}
            className="space-y-3"
        >
            {visibleFolders.length > 0 && (
            <div className="grid grid-cols-2 gap-3 mb-6">
                {visibleFolders.map((folder) => (
                <div key={folder} className={cn("bg-card hover:bg-white/5 rounded-[20px] p-4 border border-white/4 flex flex-col items-center gap-3 relative group", canEdit && "pt-14")}>
                    {canEdit && (
                        <div className="absolute top-2 right-2 flex gap-1 z-10">
                            <button type="button" aria-label={`Rename folder ${folder}`} onClick={() => { setEditingFolder(folder); setFolderNewName(folder); setIsRenamingFolder(true); }} className="p-2.5 bg-black/40 rounded-md text-white/70 hover:text-white"><Edit2 className="w-4 h-4"/></button>
                            {canDelete && <button type="button" aria-label={`Delete folder ${folder}`} onClick={() => setDeletingFolder(folder)} className="p-2.5 bg-black/40 hover:bg-red-500/80 rounded-md text-white/70 hover:text-white"><Trash2 className="w-4 h-4"/></button>}
                        </div>
                    )}
                    <button type="button" onClick={() => handleEnterFolder(folder)} className="flex flex-col items-center gap-3 w-full">
                    <div className="w-12 h-12 rounded-full bg-blue-500/10 text-blue-400 flex items-center justify-center mt-2"><Folder className="w-6 h-6" /></div>
                    <span className="font-bold text-white truncate w-full text-center">{folder}</span>
                    </button>
                </div>
                ))}
            </div>
            )}

            {itemsInCurrentPath.map((item: InventoryType, idx: number) => (
                <div
                    key={item.id}
                    className="rounded-[20px] p-5 border border-white/5 bg-card shadow-sm relative group overflow-hidden mb-3"
                >
                    <div className="absolute top-4 right-4 flex gap-2 z-10">
                        {canEdit && <button type="button" aria-label={`Edit ${item.name}`} onClick={() => { openItemForm(item); }} className="p-2 bg-black/20 hover:bg-white/10 rounded-lg text-muted-foreground hover:text-white"><Edit2 className="w-4 h-4"/></button>}
                        {canDelete && <button type="button" aria-label={`Delete ${item.name}`} onClick={() => {
                          if (!window.confirm(`Delete ${item.name}?`)) return;
                          deleteMutation.mutate(item.id, {
                            onError: (error) => toast({ title: "Could not delete item", description: error.message, variant: "destructive" }),
                            onSuccess: () => toast({ title: "Item deleted" }),
                          });
                        }} className="p-2 bg-black/20 hover:bg-red-500/20 rounded-lg text-muted-foreground hover:text-red-500"><Trash2 className="w-4 h-4"/></button>}
                    </div>

                    <div className="flex items-center gap-4 mb-5">
                    <div className="w-16 h-16 flex items-center justify-center rounded-2xl border border-white/10 bg-white/5 overflow-hidden shrink-0">
                        {renderItemIcon(item.emoji)}
                    </div>
                    
                    <div className="min-w-0">
                        <h3 className="font-bold text-[19px] text-white line-clamp-2 wrap-break-word">{item.name}</h3>
                        {searchQuery && item.category && <span className="text-[10px] text-muted-foreground block">in {item.category}</span>}
                        <div className="flex flex-wrap gap-2 mt-2">
                        <span className="text-[10px] bg-white/10 px-2 py-1 rounded text-white font-bold border border-white/5">📊 {formatQuantity(item.quantity)} {item.unit}</span>
                        <span className="text-[10px] bg-white/10 px-2 py-1 rounded text-white/80 font-bold border border-white/5">Min {item.minStock ?? 0}</span>
                        {(item.costPerUnit || 0) > 0 && <span className="text-[10px] bg-white/10 px-2 py-1 rounded text-flow-green font-bold border border-white/5">💰 {formatMoney(item.costPerUnit)}</span>}
                        </div>
                    </div>
                    </div>

                    <div className="flex items-center gap-2">
                    <span className={cn(
                      "flex-1 py-2.5 rounded-xl text-sm font-bold text-center",
                      item.status === "OK" ? "bg-flow-green text-black" : item.status === "LOW" ? "bg-flow-yellow text-black" : "bg-flow-red text-white",
                    )}>
                      {item.status}
                    </span>
                    <Button
                      type="button"
                      onClick={() => { setWasteItem(item); setWasteQty(""); setWasteReason("Expired"); }}
                      className="bg-white/10 hover:bg-white/15 text-white"
                    >
                      Record waste
                    </Button>
                    </div>
                    
                    {item.status === 'LOW' && item.lowComment && <div className="mt-3 bg-flow-yellow/10 p-3 rounded-lg border border-flow-yellow/10 text-xs text-flow-yellow italic">"{item.lowComment}"</div>}
                </div>
            ))}
            
        </motion.div>
      </AnimatePresence>
      </ListState>

      {/* --- MODALES --- */}
      <Dialog open={!!wasteItem} onOpenChange={(open) => { if (!open) setWasteItem(null); }}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white">
          <DialogHeader><DialogTitle>Record waste{wasteItem ? `: ${wasteItem.name}` : ""}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input autoFocus type="number" aria-label="Quantity wasted" value={wasteQty} onChange={(e) => setWasteQty(e.target.value)} placeholder="Quantity wasted" className="bg-black/20 border-white/10" />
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
          <DialogFooter>
            <Button onClick={submitWaste} disabled={wasteMutation.isPending} className="w-full bg-flow-red text-white font-bold">Save waste</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      {/* CREAR CARPETA */}
      <Dialog open={isAddingFolder} onOpenChange={setIsAddingFolder}><DialogContent className="bg-[#1C1C1E] border-white/10 text-white"><DialogHeader><DialogTitle>New Folder</DialogTitle></DialogHeader><label htmlFor="inventory-folder-name" className="sr-only">Folder title</label><Input id="inventory-folder-name" autoFocus value={newFolderName} onChange={e=>setNewFolderName(e.target.value)} placeholder="Folder Name" className="bg-black/20 border-white/10"/><DialogFooter><Button onClick={handleCreateFolder} className="w-full bg-blue-500 text-black font-bold">Create</Button></DialogFooter></DialogContent></Dialog>
      
      {/* RENOMBRAR CARPETA */}
      <Dialog open={isRenamingFolder} onOpenChange={setIsRenamingFolder}><DialogContent className="bg-[#1C1C1E] border-white/10 text-white"><DialogHeader><DialogTitle>Rename Folder</DialogTitle></DialogHeader><label htmlFor="inventory-rename-folder" className="sr-only">Folder title</label><Input id="inventory-rename-folder" autoFocus value={folderNewName} onChange={e=>setFolderNewName(e.target.value)} className="bg-black/20 border-white/10"/><DialogFooter><Button onClick={performRenameFolder} disabled={folderBusy} className="w-full bg-white text-black font-bold">Update</Button></DialogFooter></DialogContent></Dialog>

      {/* BORRAR CARPETA */}
      <Dialog open={!!deletingFolder} onOpenChange={() => setDeletingFolder(null)}><DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6 text-center"><DialogHeader><DialogTitle className="text-red-500">Delete Category?</DialogTitle></DialogHeader><p className="mb-4 text-sm text-muted-foreground">This will delete all items inside.</p><DialogFooter><Button onClick={performDeleteFolder} disabled={folderBusy} className="w-full bg-red-500 text-white font-bold">Delete All</Button></DialogFooter></DialogContent></Dialog>

      {/* CREAR / EDITAR ITEM */}
      <Dialog open={isAddingItem} onOpenChange={setIsAddingItem}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white p-6 rounded-2xl">
          <DialogHeader>
            <DialogTitle>{editingItem ? 'Edit Item' : 'Add Item'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="flex justify-center">
              <div className="w-24 h-24 bg-white/5 rounded-2xl flex items-center justify-center border border-white/10 overflow-hidden relative">
                {renderItemIcon(newItemIcon, true)}
                <div className="absolute bottom-0 w-full bg-black/60 text-[8px] text-center text-white py-1">PREVIEW</div>
              </div>
            </div>

            <div>
              <label htmlFor="inventory-name" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Name</label>
              <Input 
                id="inventory-name"
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)} 
                onBlur={handleNameBlur} 
                placeholder="e.g. Pepsi Can" 
                className="bg-black/20 border-white/10"
              />
            </div>

            <div className="grid grid-cols-1 gap-4">
              <div>
                <label htmlFor="inventory-icon" className="text-xs font-bold uppercase text-muted-foreground mb-1 flex justify-between">
                    <span>Icon (Emoji) OR Image URL</span>
                    <span className="text-[10px] opacity-50 flex items-center gap-1"><LinkIcon className="w-3 h-3"/> Paste Link</span>
                </label>
                <Input 
                    id="inventory-icon"
                    value={newItemIcon} 
                    onChange={(e) => { setNewItemIcon(e.target.value); setImageError(false); }} 
                    placeholder="🍔 or https://..." 
                    className="bg-black/20 border-white/10 text-center font-mono text-base md:text-sm"
                />
                <p className="text-[10px] text-muted-foreground mt-1 text-center">
                    Paste an image address (URL) to show a photo instead of an emoji.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-4">
              <div>
                <label htmlFor="inventory-qty" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Qty</label>
                <Input id="inventory-qty" type="number" value={newItemQty} onChange={(e) => setNewItemQty(e.target.value)} placeholder="0" className="bg-black/20 border-white/10"/>
              </div>
              
              <div>
                <label htmlFor="inventory-unit" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Unit</label>
                <div className="relative">
                    <select 
                        id="inventory-unit"
                        className="w-full h-10 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-base md:text-sm text-white focus:outline-none focus:ring-2 focus:ring-white/20 appearance-none cursor-pointer"
                        value={newItemUnit} 
                        onChange={(e) => setNewItemUnit(e.target.value)}
                    >
                        {!isUnit(newItemUnit) && <option value={newItemUnit}>{newItemUnit}</option>}
                        {UNITS.map((unit) => (
                          <option className="bg-[#1C1C1E]" key={unit} value={unit}>{unitLabels[unit] ?? unit}</option>
                        ))}
                    </select>
                    
                    {/* Flecha personalizada para reemplazar la del navegador */}
                    <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-muted-foreground">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
                    </div>
                </div>
              </div>

              <div>
                <label htmlFor="inventory-cost" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Cost ($)</label>
                <Input id="inventory-cost" type="number" value={newItemCost} onChange={(e) => setNewItemCost(e.target.value)} placeholder="0.00" className="bg-black/20 border-white/10"/>
              </div>

              <div>
                <label htmlFor="inventory-min-stock" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Min stock</label>
                <Input id="inventory-min-stock" type="number" value={newItemMinStock} onChange={(e) => setNewItemMinStock(e.target.value)} placeholder="0" className="bg-black/20 border-white/10"/>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button onClick={handleSaveItem} disabled={createMutation.isPending || updateMutation.isPending} className="w-full bg-flow-green text-black font-bold">
              {editingItem ? 'Update' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}