'use client';

import React, { useEffect, useRef } from 'react';
import SmartTooltip from '@/components/ui/SmartTooltip';
import { Checkbox } from '@/components/ui/Checkbox';
import { IoHelpCircleOutline } from 'react-icons/io5';
import { cn } from '@/lib/cn';

interface SettingsToggleRowProps {
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	label: string;
	icon?: React.ReactNode;
	tooltip?: string;
	hint?: string;
	disabled?: boolean;
	className?: string;
	/** Draws attention to this toggle (a link pointed here and it is still off); scrolls it into view. */
	highlighted?: boolean;
}

export function SettingsToggleRow({
	checked,
	onCheckedChange,
	label,
	icon,
	tooltip,
	hint,
	disabled = false,
	className,
	highlighted = false,
}: SettingsToggleRowProps): React.ReactElement {
	const ref = useRef<HTMLLabelElement>(null);
	useEffect(() => {
		if (!highlighted) return;
		const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		ref.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
	}, [highlighted]);
	return (
		<label
			className={cn(
				'flex cursor-pointer gap-2',
				hint ? 'items-start' : 'items-center',
				disabled && 'pointer-events-none cursor-not-allowed opacity-50',
				highlighted &&
					'-mx-1.5 rounded-md bg-amber-50 px-1.5 py-1 ring-2 ring-amber-500 dark:bg-amber-500/15 dark:ring-amber-400',
				className,
			)}
			data-highlighted={highlighted || undefined}
			ref={ref}
		>
			<Checkbox checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
			{icon ? <span className={cn('shrink-0 text-gray-600 dark:text-white', hint && 'mt-0.5')}>{icon}</span> : null}
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="flex items-center gap-1 text-sm text-gray-700 dark:text-[var(--text-primary)]">
					{label}
					{tooltip ? (
						<span className="inline-flex" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
							<SmartTooltip content={tooltip} position="top">
								<IoHelpCircleOutline className="h-3.5 w-3.5 shrink-0 cursor-help text-gray-400 hover:text-gray-600 dark:text-white" />
							</SmartTooltip>
						</span>
					) : null}
				</span>
				{hint ? <span className="text-xs text-gray-500 dark:text-[var(--text-secondary)]">{hint}</span> : null}
			</div>
		</label>
	);
}
