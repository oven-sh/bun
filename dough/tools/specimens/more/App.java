package com.example.ferry;

import static java.util.stream.Collectors.*;

import java.io.Serializable;
import java.lang.annotation.*;
import java.util.*;
import java.util.function.BiFunction;
import java.util.function.Supplier;

/**
 * Prices a crossing.
 *
 * @author the maintainers
 * @see <a href="https://example.com">{@code example.com}</a>
 */
@SuppressWarnings({"unused", "rawtypes"})
public final class App implements Runnable {
    @Retention(RetentionPolicy.RUNTIME)
    @Target({ElementType.METHOD, ElementType.TYPE_USE})
    @interface Tariff { String value() default "low"; int[] years() default {2024, 2025}; }

    private static final long BIG = 1_000_000L, MASK = 0xFF_FFL | 0b101 | 017;
    private static final char[] MARKS = {'a', '\'', '\\', '\u00e9', '\0', '\177'};
    static final double RATE = 1e-2 + .5f + 0x1.8p1 + 2d;
    private static volatile int counter;
    private final transient int[][] grid = new int[2][], other = {{1}, {2, 3,}};
    static { counter = MARKS.length; }
    { grid[0] = new int[] {4, 5}; }

    sealed interface Cargo permits Person, Vehicle {
        int cents();
        default String label() { return getClass().getSimpleName().toLowerCase(); }
        static Cargo child() { return new Person("kid", 7); }
    }

    record Person(String name, int age) implements Cargo {
        Person {
            if (age < 0) throw new IllegalArgumentException("age: " + age);
        }
        @Override public int cents() { return age < 4 ? 0 : age < 16 ? 550 : 1100; }
    }

    static non-sealed abstract class Vehicle implements Cargo, Serializable {
        private static final long serialVersionUID = -1L;
        protected final double metres;
        Vehicle(double metres) { super(); this.metres = metres; }
        protected abstract int perMetre();
        public int cents() { return (int) Math.ceil(metres) * perMetre(); }
    }

    static class Car extends Vehicle {
        Car() { this(4.5); }
        Car(double metres) { super(metres); }
        @Override @Tariff(value = "high", years = 2025) protected int perMetre() { return 530; }
    }

    enum Deck implements Supplier<String> {
        CAR(2) { @Override public String get() { return "below"; } },
        SUN(40),
        CREW;
        final int seats;
        Deck() { this(0); }
        Deck(int seats) { this.seats = seats; }
        public String get() { return name(); }
    }

    static class Gate implements AutoCloseable {
        public void close() throws IllegalStateException { synchronized (App.class) { counter++; } }
    }

    class Inner { int first() { return App.this.grid[0][0]; } }

    @SafeVarargs
    static <T extends Comparable<? super T> & Serializable> T max(T first, T... rest) {
        for (final T item : rest) if (item.compareTo(first) > 0) first = item;
        return first;
    }

    static String kind(Object o) {
        if (o instanceof Person p && p.age() >= 16) return "adult " + p.name();
        return switch (o instanceof Deck d ? d : Deck.CREW) {
            case CAR, SUN -> "deck";
            default -> {
                var text = String.valueOf(o);
                yield text.length() > 9 ? "long" : text;
            }
        };
    }

    @Override
    public void run() {
        List<Cargo> load = new ArrayList<>(List.of(new Person("Gull", 40), Cargo.child(), new Car()));
        load.add(new Vehicle(1.8) { protected int perMetre() { return 0; } });
        Map<String, Integer> sums = load.stream()
            .filter(c -> c.cents() > 0)
            .collect(groupingBy(Cargo::label, TreeMap::new, summingInt(Cargo::cents)));
        BiFunction<Integer, Integer, int[]> pair = (Integer a, Integer b) -> { return new int[] {a, b}; };
        Supplier<List<? extends Number>> none = Collections::<Integer>emptyList;

        int total = 0;
        outer:
        for (int i = 0, j = 9; i < j; i++, j--) {
            switch (i) {
                case 0: continue;
                case 1: total += 2; // falls through
                case 2: total <<= 1; break;
                default: break outer;
            }
        }
        do total >>>= 1; while (total > 4);
        try (Gate a = new Gate(); var b = new Gate()) {
            new Person("x", -1);
        } catch (IllegalArgumentException | IllegalStateException e) {
            System.out.println(e.getMessage());
        } finally {
            assert counter > 0 : "closed";
        }
        System.out.printf("""
            %s "total" %d\t%s \
            %s%n""", sums, total, max("a", "c", "b"), kind(Deck.SUN) + kind(load.get(0)));
        System.out.println(pair.apply(1, 2).length + " " + this.new Inner().first() + Deck.CAR.get() + (~MASK & BIG) + none.get());
    }

    public static void main(String... args) throws Exception {
        new App().run();
    }
}
