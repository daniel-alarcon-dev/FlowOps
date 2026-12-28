import { useState, useMemo } from 'react';
import Layout from '@/components/Layout';
import { useStore } from '@/lib/store';
import { canManageMenu, convertQuantity, isUnit, UNITS } from '@shared/access';
import type { Ingredient, Inventory, MenuItem } from '@shared/schema';
import { useMenu, useCreateMenuItem, useUpdateMenuItem, useDeleteMenuItem, useAddIngredient, useUpdateIngredient, useDeleteIngredient, useInventory } from '@/lib/hooks';
import { ListState } from '@/components/ListState';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Trash2, ChevronDown, Utensils, Edit2, Folder, ChevronLeft, FolderPlus } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast"; // Importar Toast

export default function Menu() {
  const { currentUser } = useStore();
  const { toast } = useToast();
  const { data: menu = [], isLoading, isError, refetch } = useMenu();
  const { data: inventory = [] } = useInventory();

  // --- LÓGICA DE CARPETAS ---
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);

  // 1. Obtener lista de carpetas
  const folders = useMemo(() => {
    const categories = new Set(menu.map((item) => item.category).filter(Boolean));
    return Array.from(categories).sort();
  }, [menu]);

  // 2. Filtrar items
  const displayedItems = useMemo(() => {
    if (currentFolder) {
      return menu.filter((item) => item.category === currentFolder);
    }
    return menu.filter((item) => !item.category);
  }, [menu, currentFolder]);

  // --- MUTACIONES ---
  const createMenuItemMutation = useCreateMenuItem();
  const updateMenuItemMutation = useUpdateMenuItem();
  const deleteMenuItemMutation = useDeleteMenuItem();
  const addIngredientMutation = useAddIngredient();
  const updateIngredientMutation = useUpdateIngredient();
  const deleteIngredientMutation = useDeleteIngredient();
  
  // Estados para añadir/editar platos
  const [isAddingDish, setIsAddingDish] = useState(false);
  const [newDishName, setNewDishName] = useState("");
  const [newDishCategory, setNewDishCategory] = useState(""); 
  const [editingDish, setEditingDish] = useState<string | null>(null);
  const [editDishName, setEditDishName] = useState("");
  const [editDishCategory, setEditDishCategory] = useState("");

  // Estados para Gestión de Carpetas (NUEVO)
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [folderNewName, setFolderNewName] = useState("");
  const [isRenamingFolder, setIsRenamingFolder] = useState(false);
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);

  // Estados ingredientes
  const [addingIngredientTo, setAddingIngredientTo] = useState<string | null>(null);
  const [editingIngredient, setEditingIngredient] = useState<Ingredient | null>(null);
  const [selectedInventoryId, setSelectedInventoryId] = useState<string | null>(null);
  const [ingName, setIngName] = useState("");
  const [ingQty, setIngQty] = useState("");
  const [ingUnit, setIngUnit] = useState("grams");
  const [ingNotes, setIngNotes] = useState("");
  const [expandedItems, setExpandedItems] = useState<string[]>([]);

  const mayManageMenu = canManageMenu(currentUser ?? undefined);
  const ingredientQuantity = Number(ingQty);
  const quantityUnchanged = editingIngredient != null && ingQty === String(editingIngredient.quantity);
  const canSaveIngredient = ingName.trim().length > 0
    && (quantityUnchanged || (Number.isFinite(ingredientQuantity) && ingredientQuantity > 0))
    && (isUnit(ingUnit) || ingUnit === editingIngredient?.unit);

  // --- HANDLERS CARPETAS ---

  const performRenameFolder = async () => {
    const trimmedName = folderNewName.trim();
    if (!editingFolder || !trimmedName || trimmedName === editingFolder) {
      setIsRenamingFolder(false); return;
    }
    const dishesToUpdate = menu.filter((d) => d.category === editingFolder);

    setFolderBusy(true);
    try {
      for (const dish of dishesToUpdate) {
          await updateMenuItemMutation.mutateAsync({
              id: dish.id,
              updates: { category: trimmedName }
          });
      }
      setIsRenamingFolder(false);
      setEditingFolder(null);
      toast({ title: "Category Renamed", description: `${dishesToUpdate.length} dishes moved.` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      toast({ title: "Could not rename category", description: message, variant: "destructive" });
    } finally {
      setFolderBusy(false);
    }
  };

  const performDeleteFolder = async () => {
    if (!deletingFolder) return;
    const dishesToDelete = menu.filter((d) => d.category === deletingFolder);

    setFolderBusy(true);
    try {
      for (const dish of dishesToDelete) {
          await deleteMenuItemMutation.mutateAsync(dish.id);
      }
      setDeletingFolder(null);
      toast({ title: "Category Deleted", description: `Removed category and ${dishesToDelete.length} dishes.` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      toast({ title: "Could not delete category", description: message, variant: "destructive" });
    } finally {
      setFolderBusy(false);
    }
  };

  // --- HANDLERS PLATOS ---
  const toggleExpand = (id: string) => {
    setExpandedItems(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  const handleOpenAddDish = () => {
    if (currentFolder) setNewDishCategory(currentFolder);
    else setNewDishCategory("");
    setNewDishName("");
    setIsAddingDish(true);
  };

  const handleAddDish = () => {
    const name = newDishName.trim();
    const category = newDishCategory.trim();
    if (!name || !category) return;
    createMenuItemMutation.mutate({ name, category }, {
      onError: (error) => toast({ title: "Could not save dish", description: error.message, variant: "destructive" }),
      onSuccess: () => {
        setIsAddingDish(false);
        setNewDishName("");
        if (!currentFolder) setNewDishCategory("");
        toast({ title: "Dish saved" });
      },
    });
  };

  const openEditDish = (dish: MenuItem) => {
    setEditingDish(dish.id);
    setEditDishName(dish.name);
    setEditDishCategory(dish.category);
  };

  const handleEditDish = () => {
    const name = editDishName.trim();
    const category = editDishCategory.trim();
    if (!editingDish || !name || !category) return;
    updateMenuItemMutation.mutate({ id: editingDish, updates: { name, category } }, {
      onError: (error) => toast({ title: "Could not save dish", description: error.message, variant: "destructive" }),
      onSuccess: () => {
        setEditingDish(null);
        toast({ title: "Dish saved" });
      },
    });
  };

  // --- HANDLERS INGREDIENTES ---
  const openAddIngredient = (menuId: string) => {
    setAddingIngredientTo(menuId);
    setIngName(""); setIngQty(""); setIngUnit("grams"); setIngNotes(""); setSelectedInventoryId(null);
  };

  const openEditIngredient = (ing: Ingredient) => {
    setEditingIngredient(ing);
    setIngName(ing.name); setIngQty(ing.quantity.toString()); setIngUnit(ing.unit); setIngNotes(ing.notes || "");
    setSelectedInventoryId(ing.inventoryItemId || null);
  };

  const handleSaveIngredient = () => {
    if (!canSaveIngredient) return;
    const linked = selectedInventoryId
      ? inventory.find((entry: Inventory) => entry.id === selectedInventoryId)
      : undefined;
    if (linked && convertQuantity(1, ingUnit, linked.unit ?? "units") === undefined) {
      toast({ title: "This unit cannot be converted to the stock unit", variant: "destructive" });
      return;
    }
    const unit = isUnit(ingUnit) ? ingUnit : undefined;
    const data = { name: ingName.trim(), notes: ingNotes || null };
    const onError = (error: Error) => {
      toast({ title: "Could not save ingredient", description: error.message, variant: "destructive" });
    };

    if (editingIngredient) {
      updateIngredientMutation.mutate({ id: editingIngredient.id, data: {
        ...data,
        quantity: quantityUnchanged ? undefined : ingredientQuantity,
        unit,
        inventoryItemId: selectedInventoryId === editingIngredient.inventoryItemId ? undefined : selectedInventoryId,
      } }, {
        onError,
        onSuccess: () => setEditingIngredient(null),
      });
    } else if (addingIngredientTo && unit) {
      addIngredientMutation.mutate({ id: addingIngredientTo, data: {
        ...data, unit, quantity: ingredientQuantity, inventoryItemId: selectedInventoryId,
      } }, {
        onError,
        onSuccess: () => setAddingIngredientTo(null),
      });
    }
  };

  const handleDeleteIngredient = () => {
    if (!editingIngredient) return;
    if (!window.confirm(`Delete ${editingIngredient.name}?`)) return;
    deleteIngredientMutation.mutate(editingIngredient.id, {
      onError: (error) => toast({ title: "Could not delete ingredient", description: error.message, variant: "destructive" }),
      onSuccess: () => setEditingIngredient(null),
    });
  };

  return (
    <Layout 
      title={currentFolder ? currentFolder : "Menu & Portions"}
      showBack={!currentFolder} 
      action={mayManageMenu && (
          <motion.button type="button" aria-label="Add dish" whileTap={{ scale: 0.9 }} onClick={handleOpenAddDish} className="w-9 h-9 rounded-full bg-flow-green text-black flex items-center justify-center shadow-lg shadow-flow-green/20">
            <Plus className="w-5 h-5" strokeWidth={3} />
          </motion.button>
      )}
    >
      <div className="mb-6">
        {currentFolder ? (
           <button type="button" onClick={() => setCurrentFolder(null)} className="flex items-center text-muted-foreground hover:text-white text-sm font-medium transition-colors mb-4">
             <ChevronLeft className="w-4 h-4 mr-1" /> Back to Categories
           </button>
        ) : (
           <div className="flex items-center gap-2 mb-4 text-muted-foreground text-sm">
              <Folder className="w-4 h-4" /> <span>Select a category to view dishes</span>
           </div>
        )}
      </div>

      <ListState
        isLoading={isLoading}
        isError={isError}
        isEmpty={(!currentFolder && menu.length === 0 && !mayManageMenu) || (currentFolder !== null && displayedItems.length === 0)}
        emptyLabel="No dishes here yet."
        errorLabel="Menu could not be loaded."
        onRetry={() => { void refetch(); }}
      >
      <div className="mb-6">
        {!currentFolder && (
          <div className="grid grid-cols-2 gap-3 mb-6">
            {folders.map((folderName, idx) => (
              <motion.div
                key={folderName}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: idx * 0.05 }}
                className={cn("bg-card hover:bg-white/5 rounded-[20px] p-4 border border-white/4 flex flex-col items-center gap-3 relative group", mayManageMenu && "pt-14")}
              >
                {mayManageMenu && (
                    <div className="absolute top-2 right-2 flex gap-1 z-10">
                         <button type="button" aria-label={`Rename category ${folderName}`} onClick={() => { setEditingFolder(folderName); setFolderNewName(folderName); setIsRenamingFolder(true); }} className="p-2.5 bg-black/40 rounded-md text-white/70 hover:text-white"><Edit2 className="w-4 h-4"/></button>
                         <button type="button" aria-label={`Delete category ${folderName}`} onClick={() => setDeletingFolder(folderName)} className="p-2.5 bg-black/40 hover:bg-red-500/80 rounded-md text-white/70 hover:text-white"><Trash2 className="w-4 h-4"/></button>
                    </div>
                )}

                <button type="button" onClick={() => setCurrentFolder(folderName as string)} className="flex flex-col items-center gap-3 w-full">
                <div className="w-12 h-12 rounded-full bg-teal-500/10 text-teal-400 flex items-center justify-center"><Folder className="w-6 h-6" /></div>
                <span className="font-bold text-white truncate w-full text-center">{folderName}</span>
                <span className="text-[10px] text-muted-foreground uppercase bg-white/5 px-2 py-0.5 rounded-full">{menu.filter((item) => item.category === folderName).length} items</span>
                </button>
              </motion.div>
            ))}
            
            {mayManageMenu && (
                <button type="button" onClick={handleOpenAddDish} className="bg-white/5 hover:bg-white/10 border border-dashed border-white/10 rounded-[20px] p-4 flex flex-col items-center justify-center gap-2 text-muted-foreground hover:text-white transition-colors">
                    <FolderPlus className="w-6 h-6 opacity-50" /> <span className="text-xs font-bold">New Category</span>
                </button>
            )}
          </div>
        )}
      </div>

      <div className="space-y-4">
        {displayedItems.map((dish, idx) => (
          <motion.div key={dish.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }} className="bg-card rounded-3xl border border-white/4 overflow-hidden group">
            <div className="p-5 flex items-center justify-between hover:bg-white/5 transition-colors relative">
               {mayManageMenu && (
                  <div className="absolute top-5 right-12 flex items-center gap-1 z-10">
                    <button type="button" aria-label={`Edit ${dish.name}`} onClick={() => openEditDish(dish)} className="p-2 text-muted-foreground hover:text-flow-green transition-colors"><Edit2 className="w-4 h-4" /></button>
                    <button type="button" aria-label={`Delete ${dish.name}`} onClick={() => {
                      if (!window.confirm(`Delete ${dish.name}?`)) return;
                      deleteMenuItemMutation.mutate(dish.id, {
                        onError: (error) => toast({ title: "Could not delete dish", description: error.message, variant: "destructive" }),
                        onSuccess: () => toast({ title: "Dish deleted" }),
                      });
                    }} className="p-2 text-muted-foreground hover:text-flow-red transition-colors"><Trash2 className="w-4 h-4" /></button>
                  </div>
               )}
              <button type="button" aria-expanded={expandedItems.includes(dish.id)} onClick={() => toggleExpand(dish.id)} className="flex items-center justify-between w-full text-left">
              <div className={cn("flex items-center gap-4 min-w-0", mayManageMenu && "pr-20")}>
                <div className="w-12 h-12 bg-white/5 rounded-2xl flex items-center justify-center text-flow-green shrink-0"><Utensils className="w-6 h-6" /></div>
                <div className="min-w-0"><h3 className="text-lg font-bold text-white line-clamp-2 wrap-break-word">{dish.name}</h3>{!currentFolder && <span className="text-xs font-bold text-muted-foreground bg-white/5 px-2 py-0.5 rounded">Uncategorized</span>}</div>
              </div>
              <motion.div animate={{ rotate: expandedItems.includes(dish.id) ? 180 : 0 }}><ChevronDown className="w-5 h-5 text-muted-foreground" /></motion.div>
              </button>
            </div>

            <AnimatePresence>
              {expandedItems.includes(dish.id) && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="bg-black/20 border-t border-white/4">
                  <div className="p-4 space-y-3">
                    {dish.ingredients.map((ing) => (
                      <div key={ing.id} className="flex items-center justify-between p-3 rounded-xl border border-white/5 bg-white/2">
                         <div className="flex-1"><span className="font-semibold text-white">{ing.name}</span>{ing.notes && <p className="text-xs text-muted-foreground italic mt-0.5">"{ing.notes}"</p>}</div>
                         <div className="flex items-center gap-3">
                           <div className="text-right"><span className="text-lg font-bold text-flow-green">{ing.quantity}</span><span className="text-xs text-muted-foreground uppercase ml-1 font-medium">{ing.unit}</span></div>
                           {mayManageMenu && <button type="button" aria-label={`Edit ingredient ${ing.name}`} onClick={() => openEditIngredient(ing)} className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-muted-foreground hover:text-white"><Edit2 className="w-4 h-4" /></button>}
                         </div>
                      </div>
                    ))}
                    {dish.ingredients.length === 0 && <p className="text-center text-muted-foreground text-sm py-2">No ingredients.</p>}
                    {mayManageMenu && <Button onClick={() => openAddIngredient(dish.id)} variant="ghost" className="w-full border border-dashed border-white/10 text-muted-foreground hover:text-white h-10 rounded-xl"><Plus className="w-4 h-4 mr-2" /> Add Ingredient</Button>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        ))}
      </div>
      </ListState>

      {/* --- MODALES --- */}
      
      {/* ADD/EDIT DISH */}
      <Dialog open={isAddingDish} onOpenChange={setIsAddingDish}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>Add New Dish</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div><label htmlFor="menu-dish-name" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Dish Name</label><Input id="menu-dish-name" value={newDishName} onChange={(e) => setNewDishName(e.target.value)} placeholder="e.g. Spicy Chicken" className="bg-black/20 border-white/10" /></div>
            <div><label htmlFor="menu-dish-category" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Category (Folder)</label><Input id="menu-dish-category" value={newDishCategory} onChange={(e) => setNewDishCategory(e.target.value)} placeholder="e.g. Burgers" className="bg-black/20 border-white/10" /></div>
          </div>
          <DialogFooter><Button onClick={handleAddDish} disabled={!newDishName.trim() || !newDishCategory.trim() || createMenuItemMutation.isPending} className="w-full bg-flow-green text-black font-bold">Save Dish</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingDish} onOpenChange={(open) => !open && setEditingDish(null)}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>Edit Dish</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div><label htmlFor="menu-edit-dish-name" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Dish Name</label><Input id="menu-edit-dish-name" value={editDishName} onChange={(e) => setEditDishName(e.target.value)} className="bg-black/20 border-white/10" /></div>
            <div><label htmlFor="menu-edit-dish-category" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Category (Folder)</label><Input id="menu-edit-dish-category" value={editDishCategory} onChange={(e) => setEditDishCategory(e.target.value)} className="bg-black/20 border-white/10" /></div>
          </div>
          <DialogFooter><Button onClick={handleEditDish} disabled={!editDishName.trim() || !editDishCategory.trim() || updateMenuItemMutation.isPending} className="w-full bg-flow-green text-black font-bold">Update Dish</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALES CARPETAS */}
      <Dialog open={isRenamingFolder} onOpenChange={setIsRenamingFolder}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>Rename Category</DialogTitle></DialogHeader>
          <div className="py-4">
            <label htmlFor="menu-rename-category" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Category name</label>
            <Input id="menu-rename-category" autoFocus value={folderNewName} onChange={(e) => setFolderNewName(e.target.value)} className="bg-black/20 border-white/10"/>
          </div>
          <DialogFooter><Button onClick={performRenameFolder} disabled={folderBusy} className="w-full bg-white text-black font-bold">Update Name</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deletingFolder} onOpenChange={() => setDeletingFolder(null)}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6 text-center">
          <DialogHeader><DialogTitle className="text-red-500">Delete Category?</DialogTitle></DialogHeader>
          <p className="mb-4 text-sm text-muted-foreground">This will delete all dishes inside.</p>
          <DialogFooter><Button onClick={performDeleteFolder} disabled={folderBusy} className="w-full bg-red-500 text-white font-bold">Delete All</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALES INGREDIENTES */}
      <Dialog open={!!addingIngredientTo || !!editingIngredient} onOpenChange={() => { setAddingIngredientTo(null); setEditingIngredient(null); }}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
          <DialogHeader><DialogTitle>{editingIngredient ? 'Edit Ingredient' : 'Add Ingredient'}</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <label htmlFor="menu-ingredient-inventory" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Select from Inventory</label>
              <select id="menu-ingredient-inventory" className="w-full h-10 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-base md:text-sm text-white focus:outline-none focus:ring-2 focus:ring-ring"
                onChange={(e) => {
                  const item: Inventory | undefined = inventory.find((entry: Inventory) => entry.id === e.target.value);
                  setSelectedInventoryId(item?.id ?? null);
                  if (item) {
                    setIngName(item.name);
                    setIngUnit(item.unit ?? "units");
                  }
                }}
                value={selectedInventoryId || ""}
              >
                <option value="">-- Select or type below --</option>
                {inventory.map((item: Inventory) => <option key={item.id} value={item.id}>{item.emoji} {item.name}</option>)}
              </select>
              <div className="mt-2">
                <label htmlFor="menu-ingredient-name" className="sr-only">Ingredient name</label>
                <Input id="menu-ingredient-name" value={ingName} onChange={(e) => setIngName(e.target.value)} placeholder="Or type manually..." className="bg-black/20 border-white/10 h-10 text-base md:text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
               <div><label htmlFor="menu-ingredient-qty" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Quantity</label><Input id="menu-ingredient-qty" type="number" value={ingQty} onChange={(e) => setIngQty(e.target.value)} className="bg-black/20 border-white/10"/></div>
               <div><label htmlFor="menu-ingredient-unit" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Unit</label>
                <Select value={ingUnit} onValueChange={setIngUnit}>
                  <SelectTrigger id="menu-ingredient-unit" className="bg-black/20 border-white/10"><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-[#1C1C1E] border-white/10 text-white">
                    {ingUnit && !isUnit(ingUnit) && <SelectItem value={ingUnit}>{ingUnit}</SelectItem>}
                    {UNITS.map((unit) => <SelectItem key={unit} value={unit}>{unit}</SelectItem>)}
                  </SelectContent>
                </Select>
               </div>
            </div>
            <div><label htmlFor="menu-ingredient-notes" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Notes</label><Textarea id="menu-ingredient-notes" value={ingNotes} onChange={(e) => setIngNotes(e.target.value)} className="bg-black/20 border-white/10 h-20 resize-none" /></div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
             {editingIngredient && <Button variant="ghost" onClick={handleDeleteIngredient} disabled={deleteIngredientMutation.isPending} className="text-flow-red hover:bg-flow-red/10"><Trash2 className="w-4 h-4 mr-2" />Delete</Button>}
            <Button
              onClick={handleSaveIngredient}
              disabled={!canSaveIngredient || addIngredientMutation.isPending || updateIngredientMutation.isPending}
              className="w-full bg-flow-green text-black font-bold"
            >
              {editingIngredient ? 'Update' : 'Add'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}