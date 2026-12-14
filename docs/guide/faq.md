# Frequently asked questions

## Why was my pad so large?

An early version of the foundation design made every pad at least 42 to 49 in square, even with wind and seismic off, and up to 66 x 66 x 17 in in seismic design category D. That was not the soil or the load. It was a detailing artifact: the bars had to be developed straight from the pedestal face (at least 12 in and in practice about 22 in for a #4), plus 3 in of cover on each side, plus the pedestal, so the pad could not be smaller than about 50 in however light the post. A post carrying 4,500 lb on 3,000 psf soil needs about 216 in2 of bearing, a 15 to 18 in square pad.

The design now:

- sizes a pad by bearing, uplift, overturning, sliding, punching, one-way shear and flexure, and uses **plain concrete** (ACI 318-19 Chapter 14) when it carries the load, with no bars and no development length;
- uses **hooks or #3 bars** where bars are needed, so the pad is not stretched to fit a straight bar;
- starts from a practical smallest pad (the pedestal plus 2 in each side, 12 in at least);
- takes the minimum thickness from the **Footing minimums** setting: 6 in with the IRC prescriptive set (the common local practice of a 12 in wide, 6 in thick footing with a 6 in stem wall), 8 in with ACI 318 plain concrete;
- says what set each footing's size in the **Size set by** line.

A continuous footing with a stem wall along the post lines is now the default under post-and-beam buildings. It is usually the better answer when the posts are close together or when the building has frame forces along the line, because it ties the posts together (the footing tie of ASCE 7-22 12.13 in SDC D to F) and spreads the post loads over the soil. Spread footings at each post and round piers in cardboard forms (Sonotube) remain options under Foundation type. See the [Foundation guide](/guide/foundation).
