# Java station

Guidance for the Planner, read with `brigade-config station guidance java`. Quote the parts an
item needs into its packet; cooks see only the packet.

This station only adds to code. Every code rule, tier row and handoff step still applies.

## Verify

- The gate is `./mvnw -B verify` when the repo has an executable `./mvnw`, and `mvn -B verify`
  otherwise. Paste the same command into each packet's Verify step.
- A narrowed run such as `-Dtest=WidgetTest` or `-pl <module>` proves one class or module, not
  the build. Record it as targeted and still run the full gate before handoff.
- Evidence is the Maven summary line (`BUILD SUCCESS` or `BUILD FAILURE`), the Surefire totals
  (`Tests run: N, Failures: 0, Errors: 0, Skipped: 0`) and any Checkstyle violations, pasted from
  the real output.

## Packets

- Paste the real signatures a change must fit: the interface, the record or class, its
  annotations, and the package line.
- Name the module when the build has more than one, and give its own test command.
- A change to `pom.xml` dependencies, plugins or Java version is its own item, flagged heavy,
  because every module builds against it.
- Tests go under `src/test/java` in the same package as the code they cover, with JUnit as the
  repo already uses it. Never weaken or skip a failing test to get a green build.
- Keep Checkstyle clean for the touched files; never add a suppression to pass it.

## Cooks

- Run Maven only through the gate command or the packet's narrowed command.
- Read the Surefire report under `target/surefire-reports/` when a test fails, and quote the
  failing assertion in the report.
