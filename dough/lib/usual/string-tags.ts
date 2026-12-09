export abstract class String$tags {
  anchor<T>(value?: T): string {
    return '<a name="' + $textOf(value).replaceAll('"', "&quot;") + '">' + this + "</a>";
  }

  big(): string {
    return "<big>" + this + "</big>";
  }

  bold(): string {
    return "<b>" + this + "</b>";
  }

  blink(): string {
    return "<blink>" + this + "</blink>";
  }

  fixed(): string {
    return "<tt>" + this + "</tt>";
  }

  fontcolor<T>(value?: T): string {
    return '<font color="' + $textOf(value).replaceAll('"', "&quot;") + '">' + this + "</font>";
  }

  fontsize<T>(value?: T): string {
    return '<font size="' + $textOf(value).replaceAll('"', "&quot;") + '">' + this + "</font>";
  }

  italics(): string {
    return "<i>" + this + "</i>";
  }

  link<T>(value?: T): string {
    return '<a href="' + $textOf(value).replaceAll('"', "&quot;") + '">' + this + "</a>";
  }

  small(): string {
    return "<small>" + this + "</small>";
  }

  strike(): string {
    return "<strike>" + this + "</strike>";
  }

  sub(): string {
    return "<sub>" + this + "</sub>";
  }

  sup(): string {
    return "<sup>" + this + "</sup>";
  }
}
