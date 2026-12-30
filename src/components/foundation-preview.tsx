"use client";

import { useState } from "react";
import { Info, MoreHorizontal } from "lucide-react";
import { AgencyShell, ClientShell, PublicContainer } from "./layout/foundations";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./ui/accordion";
import { Alert, Skeleton } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader } from "./ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "./ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Checkbox, FieldMessage, FormErrorSummary, Input, Label, Textarea } from "./ui/field";
import { Table, TableCell, TableHead, TableRegion } from "./ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";

export function FoundationPreview() {
  const [showDetails, setShowDetails] = useState(true);
  const [note, setNote] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const invalid = submitted && !note.trim();

  return (
    <TooltipProvider delayDuration={300}>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="border-b border-border">
        <PublicContainer className="flex min-h-16 flex-wrap items-center justify-between gap-3 py-3">
          <h1 className="text-2xl font-semibold">Ordyn</h1>

        </PublicContainer>
      </header>
      <main id="main" tabIndex={-1} className="public-container space-y-12 py-8 sm:py-12">
        <section aria-labelledby="public-preview" className="space-y-6 border-b border-border pb-8">
          <p className="text-sm text-muted-foreground">Development environment · Design foundation preview</p>
          <h2 id="public-preview" className="hero-heading max-w-3xl">Every commitment <em className="text-public-primary">counts.</em></h2>
          <p className="reading-measure text-muted-foreground">Illustrative interface samples for the public website, agency workspace and client workspace.</p>
          <div className="flex flex-wrap gap-3">
            <Button variant="public" asChild><a href="#agency-preview">Agency sample</a></Button>
            <Button variant="outline" asChild><a href="#client-preview">Client sample</a></Button>
          </div>
        </section>
        <section aria-labelledby="agency-preview" className="space-y-4">
          <h2 id="agency-preview" className="section-heading">Agency components</h2>
          <AgencyShell
            navigation={<nav aria-label="Sample navigation" className="space-y-3">
              <p className="font-semibold">Workspace preview</p>
              <div className="flex flex-wrap gap-2 lg:flex-col">
                <a href="#sample-table" className="flex min-h-(--control-height) items-center rounded-control bg-sidebar-selected px-3 py-2 text-sm font-medium text-sidebar-foreground">Project records</a>
                <a href="#client-preview" className="flex min-h-(--control-height) items-center rounded-control px-3 py-2 text-sm text-sidebar-muted hover:bg-sidebar-selected">Client sample</a>
              </div>
            </nav>}
            header={<><span className="font-semibold">Project records</span><Badge>Illustrative data</Badge></>}
          >
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                <h3 id="sample-table" className="panel-heading">Example project</h3>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="Example actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => setShowDetails(true)}>Show details</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setShowDetails(false)}>Hide details</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="success">Approved</Badge><Badge tone="pending">Pending</Badge><Badge tone="destructive">Rejected</Badge><Badge tone="info">In review</Badge><Badge>Archived</Badge>
                </div>
                {showDetails ? (
                  <>
                    <dl className="grid gap-3 border-y border-border py-4 text-sm md:hidden">
                      <div><dt className="text-muted-foreground">Project</dt><dd className="font-medium">Website accessibility and content review</dd></div>
                      <div><dt className="text-muted-foreground">Approved value</dt><dd className="font-medium tabular-nums">₹1,20,000.00</dd></div>
                      <div><dt className="mb-1 text-muted-foreground">Status</dt><dd><Badge tone="success">Approved</Badge></dd></div>
                    </dl>
                    <div className="hidden md:block">
                      <TableRegion label="Example project records">
                        <Table>
                          <caption className="sr-only">Illustrative project value</caption>
                          <thead><tr><TableHead>Project</TableHead><TableHead className="text-right">Approved value</TableHead><TableHead>Status</TableHead></tr></thead>
                          <tbody><tr><TableCell className="min-w-36 font-medium">Website accessibility and content review</TableCell><TableCell className="text-right tabular-nums whitespace-nowrap">₹1,20,000.00</TableCell><TableCell><Badge tone="success">Approved</Badge></TableCell></tr></tbody>
                        </Table>
                      </TableRegion>
                    </div>
                  </>
                ) : (
                  <div className="rounded-panel border border-border p-4 text-sm">
                    <p className="mb-2 text-muted-foreground">Example details are hidden.</p>
                    <Button variant="outline" onClick={() => setShowDetails(true)}>Show details</Button>
                  </div>
                )}
                <Alert tone="info">This record is illustrative and has no financial or approval effect.</Alert>
              </CardContent>
            </Card>
          </AgencyShell>
        </section>
        <section aria-labelledby="client-preview" className="space-y-4">
          <h2 id="client-preview" className="section-heading">Client components</h2>
          <ClientShell header={<><span className="font-semibold">Review preview</span><Badge tone="pending">Pending</Badge></>}>
            <h3 className="panel-heading mb-2">Example feedback form</h3>
            <p className="text-sm text-muted-foreground mb-6">Test form states and keyboard interactions with synthetic content.</p>
            <form className="form-container grid gap-4" onSubmit={(event) => { event.preventDefault(); setSubmitted(true); }}>
              <FormErrorSummary errors={invalid ? [{ fieldId: "example-note", message: "Enter feedback before checking the form." }] : []} />
              <div className="grid gap-2">
                <Label htmlFor="example-title">Reference</Label>
                <Input id="example-title" defaultValue="Illustrative agreement v1.0" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="example-note">Shared feedback (required)</Label>
                <Textarea id="example-note" value={note} onChange={(event) => { setNote(event.target.value); setSubmitted(false); }} aria-required="true" aria-invalid={invalid} aria-describedby={invalid ? "feedback-help feedback-error" : "feedback-help"} />
                <FieldMessage id="feedback-help">This field demonstrates client-visible feedback.</FieldMessage>
                {invalid && <FieldMessage id="feedback-error" error>Enter feedback before checking the form.</FieldMessage>}
                {submitted && !invalid && <Alert tone="success" announce>Sample validation passed.</Alert>}
              </div>
              <label className="flex min-h-(--control-height) items-center gap-3 text-sm"><Checkbox /> Acknowledge example terms</label>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit">Check example form</Button>
                <Dialog>
                  <DialogTrigger asChild><Button variant="outline">Review dialog</Button></DialogTrigger>
                  <DialogContent>
                    <DialogTitle>Review example</DialogTitle>
                    <DialogDescription>Illustrative agreement v1.0. Closing this sample creates no decision.</DialogDescription>
                    <DialogFooter><DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose><DialogClose asChild><Button>Done</Button></DialogClose></DialogFooter>
                  </DialogContent>
                </Dialog>
                <Dialog>
                  <DialogTrigger asChild><Button variant="outline">Open drawer</Button></DialogTrigger>
                  <DialogContent placement="right">
                    <DialogTitle>Example details</DialogTitle><DialogDescription>A responsive drawer for contextual information.</DialogDescription>
                    <DialogFooter><DialogClose asChild><Button>Close details</Button></DialogClose></DialogFooter>
                  </DialogContent>
                </Dialog>
                <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="About the form"><Info aria-hidden="true" /></Button></TooltipTrigger><TooltipContent>Illustrative form controls</TooltipContent></Tooltip>
              </div>
            </form>
            <Accordion type="single" collapsible className="mt-6">
              <AccordionItem value="help"><AccordionTrigger>How does this preview work?</AccordionTrigger><AccordionContent>All interactions are local component demonstrations.</AccordionContent></AccordionItem>
            </Accordion>
            <div className="mt-6 space-y-2" aria-label="Example loading placeholder">
              <span className="text-sm text-muted-foreground">Loading example</span><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" />
            </div>
          </ClientShell>
        </section>
      </main>
    </TooltipProvider>
  );
}
