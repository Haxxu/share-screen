import { Directive, ElementRef, effect, inject, input } from '@angular/core';

/**
 * Gán MediaStream vào <video>.
 *
 * Vì sao cần directive: `srcObject` là DOM property chứ không phải attribute,
 * và không truyền qua `src` được. Directive gom việc này vào một chỗ:
 * stream (signal) đổi → effect chạy lại → gán srcObject mới.
 * Dùng: <video [appSrcObject]="stream()"></video>
 */
@Directive({ selector: 'video[appSrcObject]' })
export class SrcObjectDirective {
  readonly appSrcObject = input<MediaStream | null>(null);
  private readonly video = inject<ElementRef<HTMLVideoElement>>(ElementRef).nativeElement;

  constructor() {
    effect(() => {
      const stream = this.appSrcObject();
      if (this.video.srcObject !== stream) {
        this.video.srcObject = stream;
      }
    });
  }
}
