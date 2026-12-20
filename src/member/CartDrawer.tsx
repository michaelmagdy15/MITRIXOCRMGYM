import React from 'react';
import { useCart } from './CartContext';
import { Button } from '@/components/ui/button';
import { ShoppingCart, Plus, Minus, Trash2 } from 'lucide-react';
import Checkout from './Checkout';
import { useLanguage } from '../contexts/LanguageContext';
import { triggerHaptic } from '../utils/haptics';
import { AppleBottomSheet } from './components/AppleBottomSheet';
import { AnimatePresence, motion } from 'motion/react';

export default function CartDrawer() {
  const { t } = useLanguage();
  const {
    items,
    updateQuantity,
    removeFromCart,
    totalItems,
    totalPrice,
    isCheckoutOpen,
    setIsCheckoutOpen,
    isCartOpen,
    setIsCartOpen,
  } = useCart();

  return (
    <>
      <Button
        variant="outline"
        size="icon"
        onClick={() => {
          triggerHaptic('light');
          setIsCartOpen(true);
        }}
        className="relative h-9 w-9 rounded-full border-primary/20 bg-background/50 backdrop-blur-md"
        aria-label="Open Cart"
      >
        <ShoppingCart className="h-4 w-4 text-primary" />
        <AnimatePresence mode="popLayout">
          {totalItems > 0 && (
            <motion.span
              key={totalItems}
              initial={{ scale: 0.72, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.72, opacity: 0 }}
              transition={{ type: 'spring', bounce: 0.35, duration: 0.34 }}
              className="absolute -top-1 -right-1 h-4.5 min-w-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold tabular-nums flex items-center justify-center"
            >
              {totalItems}
            </motion.span>
          )}
        </AnimatePresence>
      </Button>

      <AppleBottomSheet
        open={isCartOpen}
        onOpenChange={setIsCartOpen}
        title={
          <span className="flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-primary" />
            <span>Your Cart ({totalItems})</span>
          </span>
        }
        footer={
          items.length > 0 ? (
            <div className="space-y-3">
              <div className="flex justify-between items-center font-bold text-base">
                <span>Total</span>
                <span className="text-primary tabular-nums">
                  {totalPrice.toLocaleString()} {t('payments.currency_le')}
                </span>
              </div>
              <Button
                className="w-full h-11 rounded-xl text-sm font-bold"
                onClick={() => {
                  triggerHaptic('medium');
                  setIsCartOpen(false);
                  setIsCheckoutOpen(true);
                }}
              >
                Proceed to Checkout
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-3 py-1">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground space-y-4">
              <ShoppingCart className="h-12 w-12 opacity-20" />
              <p className="text-sm font-medium">Your cart is empty.</p>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.pkg.id}
                className="flex flex-col gap-2.5 p-3.5 bg-background/80 border border-border/70 rounded-2xl shadow-xs"
              >
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h4 className="font-bold text-sm truncate">{item.pkg.name}</h4>
                    <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                      {item.pkg.sessions} Sessions • {item.pkg.expiryDays} Days
                    </p>
                  </div>
                  <p className="font-bold text-primary text-sm shrink-0 tabular-nums">
                    {item.pkg.price.toLocaleString()} {t('payments.currency_le')}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-border/50">
                  <div className="flex items-center gap-2 bg-muted rounded-xl p-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-lg"
                      onClick={() => {
                        triggerHaptic('light');
                        updateQuantity(item.pkg.id, item.quantity - 1);
                      }}
                    >
                      <Minus className="h-3 w-3" />
                    </Button>
                    <span className="text-xs font-bold w-5 text-center tabular-nums">
                      {item.quantity}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-lg"
                      onClick={() => {
                        triggerHaptic('light');
                        updateQuantity(item.pkg.id, item.quantity + 1);
                      }}
                    >
                      <Plus className="h-3 w-3" />
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    onClick={() => {
                      triggerHaptic('light');
                      removeFromCart(item.pkg.id);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </AppleBottomSheet>

      <Checkout open={isCheckoutOpen} onOpenChange={setIsCheckoutOpen} />
    </>
  );
}
