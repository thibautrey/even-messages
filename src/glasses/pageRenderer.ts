/**
 * Message Lens - SDK page renderer
 *
 * Turns a PageSpec (from inboxLayout.ts) into Even Hub containers.
 *
 * Performance rules:
 * - Rebuild (`rebuildPageContainer`) only when the structure changes: card
 *   count/geometry, menu or image layout. Otherwise upgrade text in place with
 *   `textContainerUpgrade`, which avoids the visible repaint on the G2.
 * - Selection never changes geometry or border width, so a scroll only issues
 *   upgrades for the cards whose content changed.
 */

import {
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import {
  auditPage, INBOX_LIST_ID,
  pageContentSignature,
  pageStructureSignature,
  type PageSpec,
  type TextBoxSpec,
} from "./inboxLayout";

export type PageSendResult = "rebuilt" | "upgraded" | "unchanged" | "failed";

export interface PageImageRequest {
  key: string;
  fallbackKey?: string;
  role: "avatar" | "media";
  width: number;
  height: number;
}

export interface PageSenderDeps {
  bridge: EvenAppBridge;
  onPageRebuilt?: (page: PageSpec) => void;
  loadImage: (request: PageImageRequest) => Promise<Uint8Array | null>;
  log?: (message: string, detail?: unknown) => void;
}

/** Reusable page sender; keeps the last rendered structure/content. */
export class PageSender {
  private structure = "";
  private content = "";
  private lastTexts: TextBoxSpec[] = [];
  private sentImages = new Map<number, string>();
  private imageDisabled = false;

  constructor(private deps: PageSenderDeps) {}

  /** Forget cached state (call when the bridge restarts). */
  reset(): void {
    this.structure = "";
    this.content = "";
    this.sentImages.clear();
    this.imageDisabled = false;
  }

  /** Disable image containers after a device failure. */
  disableImages(): void {
    this.imageDisabled = true;
    this.structure = "";
  }

  get imagesEnabled(): boolean {
    return !this.imageDisabled;
  }

  /** Filter a spec down to what the device currently supports. */
  private prepare(page: PageSpec): PageSpec {
    if (!this.imageDisabled) return page;
    if (page.inboxRail) return { ...page, images: [] };
    const stripped: PageSpec = { ...page, images: [], menu: page.menu };
    // Re-center cards that were offset by an avatar column.
    const minX = Math.min(...stripped.texts.map((t) => t.x));
    return {
      ...stripped,
      texts: stripped.texts.map((t) => ({ ...t, x: Math.min(t.x, minX) })),
    };
  }

  async send(page: PageSpec): Promise<PageSendResult> {
    const prepared = this.prepare(page);
    const audit = auditPage(prepared);
    if (!audit.ok) {
      this.deps.log?.("[PageSender] page rejected", audit.issues);
      return "failed";
    }

    const structure = pageStructureSignature(prepared);
    const content = pageContentSignature(prepared);
    const needsRebuild = structure !== this.structure;

    if (!needsRebuild && content === this.content) {
      return "unchanged";
    }

    try {
      if (!needsRebuild && await this.upgrade(prepared)) {
        if (prepared.avatarCursor || prepared.fixedGrid) await this.pushImages(prepared);
        this.content = content;
        this.lastTexts = prepared.texts;
        return "upgraded";
      }
      // A refused text upgrade must not leave a stale marker cached as sent.
      this.structure = "";
      {
        const ok = await this.rebuild(prepared);
        if (!ok) return "failed";
        this.structure = structure;
        this.content = content;
        this.lastTexts = prepared.texts;
        this.sentImages.clear();
        this.deps.onPageRebuilt?.(prepared);
        await this.pushImages(prepared);
        return "rebuilt";
      }

    } catch (e) {
      this.deps.log?.("[PageSender] send failed", e);
      this.structure = "";
      return "failed";
    }
  }

  private async rebuild(page: PageSpec): Promise<boolean> {
    const { bridge } = this.deps;
    const result = await bridge.rebuildPageContainer(
      new RebuildPageContainer({
        containerTotalNum: page.texts.length + page.images.length + Number(!!page.inboxList),
        textObject: page.texts.map((text) => this.toTextContainer(text)),
        imageObject: page.images.map(
          (image) =>
            new ImageContainerProperty({
              containerID: image.id,
              containerName: image.name,
              xPosition: image.x,
              yPosition: image.y,
              width: image.width,
              height: image.height,
            }),
        ),
        listObject: page.inboxList ? [buildReplyList(
          { id: INBOX_LIST_ID, name: "inboxList" }, page.inboxList.map(item => item.label),
          page.avatarCursor ? {x:0,y:0,w:568,h:284} : page.inboxRail ? { x: 2, y: 4, w: 56, h: 248 } : { x: 4, y: 2, w: 568, h: 284 },
          !page.avatarCursor,
          page.avatarCursor,
        )] : [],
        ...(page.menu.length > 0
          ? {
              menuObject: new MenuContainerProperty({
                menuItems: page.menu.map(
                  (item) =>
                    new MenuItemProperty({
                      itemID: item.id,
                      itemName: item.label,
                    }),
                ),
              }),
            }
          : {}),
      }),
    );
    return result !== false;
  }

  private toTextContainer(text: TextBoxSpec): TextContainerProperty {
    const container = new TextContainerProperty({
      containerID: text.id,
      containerName: text.name,
      xPosition: text.x,
      yPosition: text.y,
      width: text.width,
      height: text.height,
      content: text.content,
      borderWidth: text.borderWidth,
      borderColor: text.borderColor,
      borderRadius: text.borderRadius,
      paddingLength: text.padding,
      isEventCapture: text.capture ? 1 : 0,
    });
    // Brightness 0 is meaningful (very dim); only apply a valid 0..4 value.
    container.textColor = Math.max(0, Math.min(4, text.brightness));
    return container;
  }

  private async upgrade(page: PageSpec): Promise<boolean> {
    const { bridge } = this.deps;
    for (const text of page.texts) {
      const previous = this.lastTexts.find(t => t.id === text.id);
      if (previous?.content === text.content && previous.brightness === text.brightness) continue;
      // Overwrite the previous text completely: sending a shorter string left
      // the tail of the old message on screen (residues from another chat).
      const padded = text.content.padEnd(
        Math.max(text.content.length, previous?.content.length ?? 0),
        " ",
      );
      const ok = await bridge.textContainerUpgrade(
        new TextContainerUpgrade({
          containerID: text.id,
          containerName: text.name,
          contentOffset: 0,
          contentLength: padded.length + 8,
          content: padded,
          textColor: Math.max(0, Math.min(4, text.brightness)),
        }),
      );
      if (ok === false) return false;
    }
    return true;
  }

  private async pushImages(page: PageSpec): Promise<void> {
    for (const image of page.images) {
      const key = `${image.imageKey}:${image.width}x${image.height}:${image.id}`;
      if (this.sentImages.get(image.id) === key) continue;
      const bytes = await this.deps.loadImage({
        key: image.imageKey,
        fallbackKey: image.fallbackKey,
        role: image.role ?? "avatar",
        width: image.width,
        height: image.height,
      });
      if (!bytes || bytes.length === 0) continue;
      try {
        await this.deps.bridge.updateImageRawData(
          new ImageRawDataUpdate({
            containerID: image.id,
            containerName: image.name,
            imageData: bytes,
          }),
        );
        this.sentImages.set(image.id, key);
      } catch (e) {
        this.deps.log?.("[PageSender] image update failed", e);
        this.disableImages();
        return;
      }
    }
  }

  /** Clear the page (used when leaving to a non-native state). */
  async clear(): Promise<void> {
    try {
      await this.deps.bridge.rebuildPageContainer(
        new RebuildPageContainer({
          containerTotalNum: 0,
          textObject: [],
          imageObject: [],
          listObject: [],
        }),
      );
    } catch {
      // Ignore: the device may already be gone.
    }
    this.reset();
  }
}

/** Build a ListContainer for the reply picker (native list, unchanged UX). */
export function buildReplyList(
  ids: { id: number; name: string },
  items: string[],
  geometry: { x: number; y: number; w: number; h: number },
  visible = true,
  /** Selection frame stays drawn even when the list itself is invisible. */
  selectBorder = visible,
): ListContainerProperty {
  return new ListContainerProperty({
    containerID: ids.id,
    containerName: ids.name,
    xPosition: geometry.x,
    yPosition: geometry.y,
    width: geometry.w,
    height: geometry.h,
    borderWidth: visible ? 1 : 0,
    borderColor: 9,
    borderRadius: 6,
    paddingLength: visible ? 6 : 0,
    isEventCapture: 1,
    itemContainer: new ListItemContainerProperty({
      itemCount: items.length,
      itemWidth: 0,
      isItemSelectBorderEn: selectBorder ? 1 : 0,
      itemName: items,
    }),
  });
}
